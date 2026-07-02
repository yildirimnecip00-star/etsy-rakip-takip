// ==UserScript==
// @name         Etsy Rakip Takip (Kilim) v3
// @namespace    turkishcarpetbyyldrm
// @version      2.2
// @description  Rakip fiyatları, indirimleri, dükkan satış hızı ve tahmini ciro takibi — tasarımlı panel içinde.
// @match        https://www.etsy.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var DB_KEY = 'rakipDB_v1'; // v1 verisiyle uyumlu

  // ---------------- depolama ----------------
  function loadDB() {
    var db;
    try { db = JSON.parse(GM_getValue(DB_KEY, '{"listings":{}}')); }
    catch (e) { db = { listings: {} }; }
    if (!db.listings) db.listings = {};
    if (!db.shops) db.shops = {}; // dükkan bazlı satış snapshot'ları
    return db;
  }
  function saveDB(db) { GM_setValue(DB_KEY, JSON.stringify(db)); }
  function todayISO() { return new Date().toISOString().slice(0, 10); }

  // ---------------- akıllı fiyat okuma (v1'deki bug düzeltildi) ----------------
  // "2,440.82" (US) ve "2.440,82" (TR) formatlarının ikisini de doğru okur.
  function smartPrice(txt) {
    if (txt == null) return null;
    var s = String(txt).replace(/[^\d.,]/g, '');
    if (!s) return null;
    var lastComma = s.lastIndexOf(',');
    var lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.'); // TR: 2.440,82
      else s = s.replace(/,/g, '');                                       // US: 2,440.82
    } else if (lastComma > -1) {
      // tek ayraç virgül: son gruptaki hane sayısına bak
      var tail = s.length - lastComma - 1;
      s = (tail === 3 && s.replace(/,/g, '').length > 3) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (lastDot > -1) {
      // fiyatlarda 3 ondalık olmaz: ".XXX" ile bitiyorsa binlik ayracıdır (1.234 → 1234)
      var tail2 = s.length - lastDot - 1;
      if (tail2 === 3) s = s.replace(/\./g, '');
    }
    var n = parseFloat(s);
    return isNaN(n) ? null : n;
  }

  function parseLdJson() {
    var blocks = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < blocks.length; i++) {
      try {
        var data = JSON.parse(blocks[i].textContent);
        var items = Array.isArray(data) ? data : [data];
        for (var k = 0; k < items.length; k++) {
          if (items[k]['@type'] === 'Product') return items[k];
        }
      } catch (e) { /* geç */ }
    }
    return null;
  }

  function getListingIdFromUrl(url) {
    var m = url.match(/\/listing\/(\d+)/);
    return m ? m[1] : null;
  }

  function pageText(sel) {
    var el = document.querySelector(sel);
    return el ? el.textContent.trim() : '';
  }

  // ---------------- listing sayfası: detaylı yakalama ----------------
  function extractListingPage() {
    var id = getListingIdFromUrl(location.href);
    if (!id) return null;

    var ld = parseLdJson();
    var title = '', price = null, currency = '', reviews = null, rating = null, shop = '';

    if (ld) {
      title = ld.name || '';
      shop = (ld.brand && (ld.brand.name || ld.brand)) || '';
      if (ld.offers) {
        var offer = Array.isArray(ld.offers) ? ld.offers[0] : ld.offers;
        price = smartPrice(offer.price || offer.lowPrice);
        currency = offer.priceCurrency || '';
      }
      if (ld.aggregateRating) {
        reviews = parseInt(ld.aggregateRating.reviewCount || ld.aggregateRating.ratingCount || 0, 10);
        rating = parseFloat(ld.aggregateRating.ratingValue || 0);
      }
    }

    if (!title) title = pageText('h1');
    if (price == null) {
      price = smartPrice(pageText('[data-buy-box-region="price"] .wt-text-title-larger') ||
                         pageText('[data-buy-box-region="price"] p'));
    }
    if (!shop) {
      var shopLink = document.querySelector('a[href*="/shop/"]');
      if (shopLink) { var sm = shopLink.href.match(/\/shop\/([^/?#]+)/); if (sm) shop = sm[1]; }
    }

    // indirim: üstü çizili eski fiyat
    var origPrice = null, discountPct = null;
    var strike = document.querySelector('[data-buy-box-region="price"] .wt-text-strikethrough, [data-buy-box-region="price"] del, .wt-text-strikethrough');
    if (strike) {
      origPrice = smartPrice(strike.textContent);
      if (origPrice && price && origPrice > price) {
        discountPct = Math.round((1 - price / origPrice) * 100);
      }
    }

    // rozetler ve aciliyet metinleri
    var badges = [];
    var bodyTxt = document.body.innerText || '';
    if (/bestseller|çok satan/i.test(bodyTxt)) badges.push('Bestseller');
    if (/etsy'?s pick|etsy seçimi/i.test(bodyTxt)) badges.push("Etsy's Pick");
    if (/star seller|yıldızlı satıcı/i.test(bodyTxt)) badges.push('Star Seller');
    if (/free shipping|ücretsiz kargo|ücretsiz gönderim/i.test(bodyTxt)) badges.push('Ücretsiz kargo');

    var cartsTxt = '';
    var cartMatch = bodyTxt.match(/(\d+)\s*(people'?s carts|kişinin sepetinde)/i);
    if (cartMatch) cartsTxt = cartMatch[1] + ' sepette';

    return {
      id: id, title: title, shop: shop,
      url: 'https://www.etsy.com/listing/' + id,
      snapshot: {
        date: todayISO(),
        price: price, currency: currency,
        origPrice: origPrice, discountPct: discountPct,
        reviews: reviews, rating: rating,
        badges: badges, carts: cartsTxt
      }
    };
  }

  // ---------------- dükkan sayfası: toplu yakalama ----------------
  function extractShopPage() {
    var shopMatch = location.href.match(/\/shop\/([^/?#]+)/);
    var shop = shopMatch ? shopMatch[1] : '';
    var cards = document.querySelectorAll('[data-listing-id]');
    var results = [], seen = {};

    cards.forEach(function (card) {
      var id = card.getAttribute('data-listing-id');
      if (!id || seen[id]) return;
      seen[id] = 1;

      var titleEl = card.querySelector('h3, h2, .v2-listing-card__title');
      if (!titleEl) return;

      // güncel fiyat + varsa üstü çizili eski fiyat
      var price = null, origPrice = null, discountPct = null, currency = '';
      var strikeEl = card.querySelector('.wt-text-strikethrough .currency-value, del .currency-value');
      var priceEls = card.querySelectorAll('.currency-value');
      var symbolEl = card.querySelector('.currency-symbol');
      if (symbolEl) currency = symbolEl.textContent.trim();

      if (priceEls.length) {
        // ilk currency-value genelde satış fiyatı; strikethrough içindeyse atla
        for (var i = 0; i < priceEls.length; i++) {
          var inStrike = priceEls[i].closest('.wt-text-strikethrough, del');
          var v = smartPrice(priceEls[i].textContent);
          if (inStrike) { if (origPrice == null) origPrice = v; }
          else if (price == null) { price = v; }
        }
      }
      if (strikeEl && origPrice == null) origPrice = smartPrice(strikeEl.textContent);
      if (origPrice && price && origPrice > price) discountPct = Math.round((1 - price / origPrice) * 100);

      var badges = [];
      if (/bestseller|çok satan/i.test(card.innerText)) badges.push('Bestseller');
      if (/free shipping|ücretsiz kargo/i.test(card.innerText)) badges.push('Ücretsiz kargo');

      results.push({
        id: id, title: titleEl.textContent.trim(), shop: shop,
        url: 'https://www.etsy.com/listing/' + id,
        snapshot: {
          date: todayISO(), price: price, currency: currency,
          origPrice: origPrice, discountPct: discountPct,
          reviews: null, rating: null, badges: badges, carts: ''
        }
      });
    });
    return results;
  }

  // ---------------- dükkan toplam satışını oku ----------------
  // Dükkan sayfasında "1.234 sales / satış" metnini yakalar. İki yakalama
  // arasındaki fark = o aralıkta yapılan GERÇEK satış adedi.
  function extractShopSales() {
    // önce satış sayısına giden link/rozet (en güvenilir)
    var els = document.querySelectorAll('a[href*="reviews"], span, div');
    var best = null;
    var re = /^([\d.,]+)\s*(sales|satış|satis)/i;
    for (var i = 0; i < els.length; i++) {
      var t = (els[i].textContent || '').trim();
      if (t.length > 30) continue;
      var m = t.match(re);
      if (m) {
        var n = smartPrice(m[1]);
        if (n != null && n >= 0) { best = Math.round(n); break; }
      }
    }
    if (best == null) {
      var bm = (document.body.innerText || '').match(/([\d.,]+)\s*(sales|satış)/i);
      if (bm) { var n2 = smartPrice(bm[1]); if (n2 != null) best = Math.round(n2); }
    }
    return best;
  }

  function upsertShop(db, shop, totalSales) {
    if (!shop || totalSales == null) return;
    var s = db.shops[shop] = db.shops[shop] || { snapshots: [] };
    var last = s.snapshots[s.snapshots.length - 1];
    if (last && last.date === todayISO()) last.totalSales = totalSales;
    else s.snapshots.push({ date: todayISO(), totalSales: totalSales });
  }


  function upsert(db, item) {
    var existing = db.listings[item.id];
    var changed = null;
    if (!existing) {
      db.listings[item.id] = { title: item.title, shop: item.shop, url: item.url, snapshots: [item.snapshot] };
      changed = 'yeni';
    } else {
      existing.title = item.title || existing.title;
      existing.shop = item.shop || existing.shop;
      var last = existing.snapshots[existing.snapshots.length - 1];
      if (last.date === item.snapshot.date) {
        existing.snapshots[existing.snapshots.length - 1] = item.snapshot;
      } else {
        existing.snapshots.push(item.snapshot);
      }
      if (last.price != null && item.snapshot.price != null && last.price !== item.snapshot.price) {
        changed = item.snapshot.price > last.price ? 'zam' : 'indirim';
      }
    }
    return changed;
  }

  // ---------------- stil ----------------
  var css = [
    '#rt-box{position:fixed;bottom:18px;right:18px;z-index:999999;font-family:-apple-system,"Segoe UI",sans-serif}',
    '#rt-btn{background:#2C3A5B;color:#F6F4EF;border:none;border-radius:24px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}',
    '#rt-btn:hover{background:#3d4f78}',
    '#rt-menu{display:none;position:fixed;bottom:70px;right:18px;width:260px;background:#fff;border:1px solid #d9d4c8;border-radius:10px;padding:12px;box-shadow:0 8px 28px rgba(0,0,0,.2);font-size:13px;color:#22242A}',
    '#rt-menu button{width:100%;margin-top:6px;padding:9px;border-radius:6px;border:1px solid #c9c3b4;background:#F6F4EF;cursor:pointer;font-size:13px;font-weight:500}',
    '#rt-menu button:hover{background:#ece8dd}',
    '#rt-menu .rt-primary{background:#2C3A5B;color:#fff;border-color:#2C3A5B}',
    '#rt-menu .rt-primary:hover{background:#3d4f78}',
    '#rt-toast{position:fixed;bottom:70px;right:18px;z-index:1000000;background:#5C7A4F;color:#fff;padding:10px 16px;border-radius:8px;font-size:13px;display:none;max-width:320px}',
    /* --- tam sayfa panel --- */
    '#rt-overlay{display:none;position:fixed;inset:0;z-index:999998;background:rgba(35,37,43,.55);overflow:auto;padding:30px 16px}',
    '#rt-panel{max-width:1120px;margin:0 auto;background:#EFEDE6;border-radius:14px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35);color:#23252B}',
    '#rt-weave{height:12px;background:repeating-linear-gradient(135deg,#2C3A5B 0 8px,#A63A2E 8px 16px,#EFEDE6 16px 20px,#5C7A4F 20px 28px,#EFEDE6 28px 32px)}',
    '#rt-head{background:#2C3A5B;color:#F6F4EF;padding:16px 22px;display:flex;justify-content:space-between;align-items:center}',
    '#rt-head h2{margin:0;font-size:17px;font-weight:700;letter-spacing:-.01em}',
    '#rt-head .sub{color:#c8cede;font-size:12px;margin-top:2px}',
    '#rt-close{background:transparent;border:1px solid #5a688f;color:#F6F4EF;border-radius:7px;padding:6px 14px;cursor:pointer;font-size:13px}',
    '#rt-close:hover{background:#3d4f78}',
    /* --- sol sekmeler + içerik --- */
    '#rt-layout{display:flex;min-height:420px}',
    '#rt-side{width:220px;flex:none;background:#E6E2D6;border-right:1px solid #D8D3C5;padding:12px 0}',
    '.rt-tab{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:left;background:none;border:none;cursor:pointer;padding:10px 16px;font-size:13.5px;color:#3c3e46;font-family:inherit;border-left:3px solid transparent}',
    '.rt-tab:hover{background:#efece2}',
    '.rt-tab.active{background:#EFEDE6;border-left-color:#A63A2E;font-weight:700;color:#23252B}',
    '.rt-tab .rt-cnt{font-size:11px;color:#8a8c94;font-weight:400}',
    '.rt-tab .rt-dot{width:8px;height:8px;border-radius:50%;background:#A63A2E;flex:none}',
    '.rt-side-h{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:#8a8c94;padding:14px 16px 5px;font-weight:700}',
    '#rt-body{padding:18px 22px 26px;flex:1;min-width:0}',
    '.rt-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:16px}',
    '.rt-card{background:#fff;border:1px solid #D8D3C5;border-radius:9px;padding:11px 13px}',
    '.rt-card .n{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}',
    '.rt-card .l{font-size:11.5px;color:#6b6d75;margin-top:1px}',
    '.rt-card.alert .n{color:#A63A2E}',
    '.rt-ctrl{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px;font-size:13px}',
    '.rt-ctrl select,.rt-ctrl input[type=search]{padding:7px 10px;border-radius:7px;border:1px solid #D8D3C5;background:#fff;font-size:13px}',
    '.rt-ctrl label{display:flex;align-items:center;gap:5px}',
    '.rt-shop-h{font-size:14px;font-weight:700;margin:18px 0 8px;display:flex;align-items:center;gap:8px}',
    '.rt-shop-h .cnt{font-weight:400;color:#6b6d75;font-size:12.5px}',
    'table.rt-t{width:100%;border-collapse:collapse;background:#fff;border:1px solid #D8D3C5;border-radius:9px;overflow:hidden;font-size:13px}',
    '.rt-t th{text-align:left;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#6b6d75;padding:8px 10px;border-bottom:1px solid #D8D3C5;background:#faf9f4;font-weight:600}',
    '.rt-t td{padding:8px 10px;border-bottom:1px solid #eceade;vertical-align:middle}',
    '.rt-t tr:last-child td{border-bottom:none}',
    '.rt-t tr:hover td{background:#faf9f2}',
    '.rt-num{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}',
    '.rt-down{color:#A63A2E;font-weight:700}',
    '.rt-up{color:#5C7A4F;font-weight:700}',
    '.rt-badge{display:inline-block;font-size:10.5px;font-weight:600;padding:2px 7px;border-radius:4px;margin:1px 3px 1px 0;background:#e2e6f0;color:#2C3A5B}',
    '.rt-badge.hot{background:#f3e2df;color:#A63A2E}',
    '.rt-badge.disc{background:#f0e6d2;color:#8a6420}',
    '.rt-spark{display:inline-flex;align-items:flex-end;gap:2px;height:22px}',
    '.rt-spark i{display:block;width:5px;background:#2C3A5B;border-radius:1px;min-height:3px}',
    '.rt-spark i.last{background:#A63A2E}',
    '.rt-title a{color:#2C3A5B;text-decoration:none}',
    '.rt-title a:hover{text-decoration:underline}',
    '.rt-old{color:#8a8c94;text-decoration:line-through;font-size:11.5px;margin-right:4px}',
    '.rt-del{background:none;border:none;color:#b0a999;cursor:pointer;font-size:15px;padding:2px 6px}',
    '.rt-del:hover{color:#A63A2E}',
    '.rt-empty{background:#fff;border:1px dashed #D8D3C5;border-radius:9px;padding:28px;text-align:center;color:#6b6d75}',
    '@media(max-width:700px){.rt-hide-m{display:none}#rt-layout{flex-direction:column}#rt-side{width:100%;display:flex;overflow-x:auto;padding:6px}.rt-tab{border-left:none;border-bottom:3px solid transparent;white-space:nowrap}.rt-tab.active{border-bottom-color:#A63A2E}.rt-side-h{display:none}}'
  ].join('\n');

  // ---------------- yardımcılar ----------------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function fmtN(n, d) {
    if (n == null || isNaN(n)) return '—';
    return n.toLocaleString('tr-TR', { maximumFractionDigits: d == null ? 2 : d });
  }
  function toast(msg, color) {
    var t = document.getElementById('rt-toast');
    t.textContent = msg;
    t.style.background = color || '#5C7A4F';
    t.style.display = 'block';
    setTimeout(function () { t.style.display = 'none'; }, 3000);
  }

  // ---------------- panel çizimi ----------------
  function openPanel() {
    document.getElementById('rt-overlay').style.display = 'block';
    document.getElementById('rt-menu').style.display = 'none';
    renderPanel();
  }

  var currentTab = '__ozet__'; // aktif sekme, oturum boyunca hatırlanır

  function buildRows(db) {
    return Object.keys(db.listings).map(function (id) {
      var l = db.listings[id];
      var snaps = l.snapshots || [];
      var last = snaps[snaps.length - 1] || {};
      var prev = snaps.length > 1 ? snaps[snaps.length - 2] : null;
      var first = snaps[0] || {};
      return {
        id: id, title: l.title || '', shop: l.shop || '(dukkan?)', url: l.url,
        snaps: snaps, last: last,
        dPrev: (prev && prev.price != null && last.price != null) ? last.price - prev.price : null,
        dFirst: (snaps.length > 1 && first.price != null && last.price != null) ? last.price - first.price : null,
        dRev: (prev && prev.reviews != null && last.reviews != null) ? last.reviews - prev.reviews : null
      };
    });
  }

  function renderPanel() {
    var db = loadDB();
    var side = document.getElementById('rt-side');
    var body = document.getElementById('rt-body');
    var rows = buildRows(db);

    if (!rows.length) {
      side.innerHTML = '';
      body.innerHTML = '<div class="rt-empty"><b>Henüz veri yok.</b><br>Bir rakip listing ya da dükkan sayfasına git, "Bu sayfayı yakala"ya bas.</div>';
      return;
    }

    // dükkan listesi + değişim işaretleri
    var shops = {};
    rows.forEach(function (r) {
      var s = shops[r.shop] = shops[r.shop] || { count: 0, changed: false };
      s.count++;
      if (r.dPrev != null && r.dPrev !== 0) s.changed = true;
    });
    var shopKeys = Object.keys(shops).sort();
    if (currentTab !== '__ozet__' && shopKeys.indexOf(currentTab) === -1) currentTab = '__ozet__';

    // ---- SOL SEKMELER ----
    var nav = '<button class="rt-tab' + (currentTab === '__ozet__' ? ' active' : '') + '" data-tab="__ozet__">Genel Bakış <span class="rt-cnt">' + rows.length + '</span></button>';
    nav += '<div class="rt-side-h">Dükkanlar</div>';
    shopKeys.forEach(function (s) {
      nav += '<button class="rt-tab' + (currentTab === s ? ' active' : '') + '" data-tab="' + esc(s) + '">' +
        '<span style="overflow:hidden;text-overflow:ellipsis">' + esc(s) + '</span>' +
        (shops[s].changed ? '<span class="rt-dot" title="fiyat değişimi var"></span>' : '<span class="rt-cnt">' + shops[s].count + '</span>') +
        '</button>';
    });
    side.innerHTML = nav;
    side.querySelectorAll('.rt-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        currentTab = btn.getAttribute('data-tab');
        renderPanel();
      });
    });

    // ---- İÇERİK ----
    body.innerHTML = (currentTab === '__ozet__') ? ozetHtml(db, rows) : shopTabHtml(db, rows, currentTab);
    wireContent(body);
  }

  // -------- Genel Bakış sekmesi --------
  function ozetHtml(db, rows) {
    var changed = 0, drops = 0, discounted = 0, prices = [];
    var shopSet = {};
    rows.forEach(function (r) {
      shopSet[r.shop] = 1;
      if (r.dPrev != null && r.dPrev !== 0) { changed++; if (r.dPrev < 0) drops++; }
      if (r.last.discountPct) discounted++;
      if (r.last.price != null) prices.push(r.last.price);
    });
    var avg = prices.length ? prices.reduce(function (a, b) { return a + b; }, 0) / prices.length : null;

    var html = '<div class="rt-cards">' +
      cardHtml(rows.length, 'listing') +
      cardHtml(Object.keys(shopSet).length, 'dükkan') +
      cardHtml(changed, 'fiyat değişimi', changed ? 'alert' : '') +
      cardHtml(drops, 'fiyat düşüren', drops ? 'alert' : '') +
      cardHtml(discounted, 'indirimde') +
      cardHtml(fmtN(avg, 0), 'ort. fiyat') +
      '</div>';

    html += shopSalesTableHtml(db, rows, null);

    // en büyük hareketler
    var movers = rows.filter(function (r) { return r.dPrev != null && r.dPrev !== 0; });
    movers.sort(function (a, b) { return Math.abs(b.dPrev) - Math.abs(a.dPrev); });
    if (movers.length) {
      html += '<div class="rt-shop-h">Son değişimler <span class="cnt">tüm dükkanlar, en büyük hareket önce</span></div>';
      html += '<table class="rt-t"><tr><th>Dükkan</th><th>Listing</th><th class="rt-num">Fiyat</th><th class="rt-num">Δ</th></tr>';
      movers.slice(0, 10).forEach(function (r) {
        html += '<tr><td>' + esc(r.shop) + '</td>' +
          '<td class="rt-title"><a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title.slice(0, 50)) + '</a></td>' +
          '<td class="rt-num">' + fmtN(r.last.price, 0) + ' ' + esc(r.last.currency || '') + '</td>' +
          '<td class="rt-num">' + deltaHtml(r.dPrev) + '</td></tr>';
      });
      html += '</table>';
    }
    return html;
  }

  // -------- dükkan satış hızı tablosu (tek dükkan ya da hepsi) --------
  function shopSalesTableHtml(db, rows, onlyShop) {
    var shopNames = Object.keys(db.shops || {}).filter(function (s) { return !onlyShop || s === onlyShop; });
    if (!shopNames.length) return onlyShop
      ? '<div class="rt-note">Bu dükkanın toplam satış sayısı henüz kaydedilmedi — dükkan ana sayfasında "Bu sayfayı yakala"ya bas.</div>'
      : '';

    var avgPriceByShop = {};
    rows.forEach(function (r) {
      if (r.last.price == null) return;
      (avgPriceByShop[r.shop] = avgPriceByShop[r.shop] || []).push(r.last.price);
    });

    var html = '<div class="rt-shop-h">Dükkan satış hızı <span class="cnt">iki yakalama arasındaki gerçek satış farkından</span></div>';
    html += '<table class="rt-t"><tr><th>Dükkan</th><th class="rt-num">Toplam satış</th>' +
      '<th class="rt-num">Δ satış</th><th class="rt-num">Gün</th><th class="rt-num">Satış/gün</th>' +
      '<th class="rt-num rt-hide-m">Tahmini ciro/gün*</th><th class="rt-num rt-hide-m">Tahmini ciro/ay*</th></tr>';

    shopNames.sort().forEach(function (sn) {
      var snaps = db.shops[sn].snapshots || [];
      if (!snaps.length) return;
      var lastS = snaps[snaps.length - 1];
      var firstS = snaps[0];
      var dSales = null, days = null, rate = null;
      if (snaps.length > 1) {
        dSales = lastS.totalSales - firstS.totalSales;
        days = Math.max(1, Math.round((new Date(lastS.date) - new Date(firstS.date)) / 86400000));
        rate = dSales / days;
      }
      var ps = avgPriceByShop[sn] || [];
      var avgP = ps.length ? ps.reduce(function (a, b) { return a + b; }, 0) / ps.length : null;
      var revDay = (rate != null && avgP != null) ? rate * avgP : null;

      html += '<tr><td><b>' + esc(sn) + '</b></td>' +
        '<td class="rt-num">' + fmtN(lastS.totalSales, 0) + '</td>' +
        '<td class="rt-num">' + (dSales == null ? '<span style="color:#b0a999">2. yakalama bekleniyor</span>' : '<span class="rt-up">+' + fmtN(dSales, 0) + '</span>') + '</td>' +
        '<td class="rt-num">' + (days == null ? '—' : days) + '</td>' +
        '<td class="rt-num">' + (rate == null ? '—' : '<b>' + fmtN(rate, 1) + '</b>') + '</td>' +
        '<td class="rt-num rt-hide-m">' + (revDay == null ? '—' : '~' + fmtN(revDay, 0)) + '</td>' +
        '<td class="rt-num rt-hide-m">' + (revDay == null ? '—' : '<b>~' + fmtN(revDay * 30, 0) + '</b>') + '</td></tr>';
    });
    html += '</table>' +
      '<div class="rt-note">* Ciro tahmini = satış/gün × dükkanın takipteki listing\'lerinin ortalama fiyatı. Kıyas aracı, gerçek rakam değil.</div>';
    return html;
  }

  // -------- tek dükkan sekmesi --------
  var tabFilters = { q: '', onlyCh: false }; // sekmeler arası ortak filtre durumu

  function shopTabHtml(db, rows, shop) {
    var list = rows.filter(function (r) { return r.shop === shop; });

    var changed = 0, discounted = 0, prices = [];
    list.forEach(function (r) {
      if (r.dPrev != null && r.dPrev !== 0) changed++;
      if (r.last.discountPct) discounted++;
      if (r.last.price != null) prices.push(r.last.price);
    });
    var avg = prices.length ? prices.reduce(function (a, b) { return a + b; }, 0) / prices.length : null;

    var html = '<div class="rt-cards">' +
      cardHtml(list.length, 'takipteki listing') +
      cardHtml(changed, 'fiyat değişimi', changed ? 'alert' : '') +
      cardHtml(discounted, 'indirimde') +
      cardHtml(fmtN(avg, 0), 'ort. fiyat') +
      '</div>';

    html += shopSalesTableHtml(db, rows, shop);

    html += '<div class="rt-ctrl">' +
      '<input type="search" id="rt-fq" placeholder="Başlıkta ara..." value="' + esc(tabFilters.q) + '">' +
      '<label><input type="checkbox" id="rt-fch"' + (tabFilters.onlyCh ? ' checked' : '') + '> Sadece fiyatı değişenler</label>' +
      '</div>';

    var view = list.filter(function (r) {
      if (tabFilters.q && r.title.toLowerCase().indexOf(tabFilters.q.toLowerCase()) === -1) return false;
      if (tabFilters.onlyCh && !(r.dPrev != null && r.dPrev !== 0)) return false;
      return true;
    });
    view.sort(function (a, b) { return Math.abs(b.dPrev || 0) - Math.abs(a.dPrev || 0); });

    html += '<div class="rt-shop-h">Ürünler <span class="cnt">' + view.length + ' listing</span></div>';
    html += '<table class="rt-t"><tr><th>Listing</th><th class="rt-num">Fiyat</th><th class="rt-num">Δ önceki</th>' +
      '<th class="rt-hide-m">Geçmiş</th><th class="rt-num rt-hide-m">Yorum</th><th class="rt-num rt-hide-m">Tahm. satış*</th><th class="rt-hide-m">Detay</th><th class="rt-hide-m">Son</th><th></th></tr>';

    view.forEach(function (r) {
      var last = r.last;
      var priceCell = (last.origPrice ? '<span class="rt-old">' + fmtN(last.origPrice, 0) + '</span>' : '') +
        '<b>' + fmtN(last.price, 0) + '</b> ' + esc(last.currency || '');
      var badges = '';
      if (last.discountPct) badges += '<span class="rt-badge disc">−%' + last.discountPct + '</span>';
      (last.badges || []).forEach(function (b) {
        badges += '<span class="rt-badge' + (b === 'Bestseller' ? ' hot' : '') + '">' + esc(b) + '</span>';
      });
      if (last.carts) badges += '<span class="rt-badge hot">' + esc(last.carts) + '</span>';
      var revCell = fmtN(last.reviews, 0) +
        (r.dRev ? ' <span class="rt-up">+' + r.dRev + '</span>' : '') +
        (last.rating ? ' <span style="color:#8a8c94;font-size:11px">★' + last.rating.toFixed(1) + '</span>' : '');

      var estCell = '<span style="color:#b0a999">—</span>';
      if (r.dRev != null && r.dRev > 0) {
        var estSales = r.dRev * 5;
        var estRev = last.price != null ? estSales * last.price : null;
        estCell = '<b>~' + estSales + '</b>' +
          (estRev != null ? '<br><span style="font-size:11px;color:#6b6d75">~' + fmtN(estRev, 0) + ' ' + esc(last.currency || '') + '</span>' : '');
      }

      html += '<tr>' +
        '<td class="rt-title"><a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title.slice(0, 55)) + (r.title.length > 55 ? '…' : '') + '</a></td>' +
        '<td class="rt-num">' + priceCell + '</td>' +
        '<td class="rt-num">' + deltaHtml(r.dPrev) + '</td>' +
        '<td class="rt-hide-m">' + sparkHtml(r.snaps) + '</td>' +
        '<td class="rt-num rt-hide-m">' + revCell + '</td>' +
        '<td class="rt-num rt-hide-m">' + estCell + '</td>' +
        '<td class="rt-hide-m">' + (badges || '<span style="color:#b0a999">—</span>') + '</td>' +
        '<td class="rt-hide-m" style="font-size:12px;color:#6b6d75;white-space:nowrap">' + esc(last.date || '') + '</td>' +
        '<td><button class="rt-del" data-id="' + esc(r.id) + '" title="Takipten çıkar">✕</button></td>' +
        '</tr>';
    });
    if (!view.length) html += '<tr><td colspan="9" style="text-align:center;color:#6b6d75">Filtreye uyan ürün yok</td></tr>';
    html += '</table>';
    html += '<div class="rt-note">* Ürün bazlı tahmin: yorum artışı × 5 (Etsy\'de kabaca her 5 satışa 1 yorum). Yorum verisi sadece listing sayfası yakalamasından gelir.</div>';
    return html;
  }

  // -------- içerik olayları --------
  function wireContent(body) {
    var fq = body.querySelector('#rt-fq');
    var fch = body.querySelector('#rt-fch');
    if (fq) fq.addEventListener('input', function () {
      tabFilters.q = fq.value;
      renderPanel();
      var nf = document.querySelector('#rt-fq');
      if (nf) { nf.focus(); nf.setSelectionRange(nf.value.length, nf.value.length); }
    });
    if (fch) fch.addEventListener('change', function () { tabFilters.onlyCh = fch.checked; renderPanel(); });
    body.querySelectorAll('.rt-del').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var db2 = loadDB();
        delete db2.listings[btn.getAttribute('data-id')];
        saveDB(db2);
        renderPanel();
      });
    });
  }

  function cardHtml(n, l, cls) {
    return '<div class="rt-card ' + (cls || '') + '"><div class="n">' + n + '</div><div class="l">' + l + '</div></div>';
  }
  function deltaHtml(d) {
    if (d == null || d === 0) return '<span style="color:#b0a999">—</span>';
    var cls = d < 0 ? 'rt-down' : 'rt-up';
    return '<span class="' + cls + '">' + (d > 0 ? '▲ +' : '▼ ') + fmtN(d, 0) + '</span>';
  }
  // mini fiyat geçmişi çubukları (son 8 snapshot)
  function sparkHtml(snaps) {
    var ps = snaps.map(function (s) { return s.price; }).filter(function (p) { return p != null; }).slice(-8);
    if (ps.length < 2) return '<span style="color:#b0a999;font-size:11px">tek kayıt</span>';
    var mn = Math.min.apply(null, ps), mx = Math.max.apply(null, ps);
    var range = mx - mn || 1;
    return '<span class="rt-spark" title="' + ps.map(function (p) { return fmtN(p, 0); }).join(' → ') + '">' +
      ps.map(function (p, i) {
        var h = 4 + Math.round(((p - mn) / range) * 18);
        return '<i style="height:' + h + 'px" class="' + (i === ps.length - 1 ? 'last' : '') + '"></i>';
      }).join('') + '</span>';
  }

  // ---------------- yakalama ----------------
  function capture() {
    var db = loadDB();
    var isListing = /\/listing\/\d+/.test(location.href);
    var isShop = /\/shop\//.test(location.href);

    if (isListing) {
      var item = extractListingPage();
      if (!item || !item.title) { toast('Veri okunamadı — sayfa tam yüklendi mi?', '#A63A2E'); return; }
      var ch = upsert(db, item);
      saveDB(db);
      if (ch === 'indirim') toast('Kaydedildi — rakip fiyat DÜŞÜRMÜŞ: ' + fmtN(item.snapshot.price, 0) + ' ' + item.snapshot.currency, '#A63A2E');
      else if (ch === 'zam') toast('Kaydedildi — rakip fiyat ARTIRMIŞ: ' + fmtN(item.snapshot.price, 0) + ' ' + item.snapshot.currency);
      else toast(ch === 'yeni' ? 'Yeni listing kaydedildi ✓' : 'Snapshot güncellendi ✓');
    } else if (isShop) {
      var items = extractShopPage();
      if (!items.length) { toast('Bu sayfada listing kartı bulunamadı', '#A63A2E'); return; }
      var yeni = 0, degisen = 0;
      items.forEach(function (it) {
        var c = upsert(db, it);
        if (c === 'yeni') yeni++;
        else if (c === 'zam' || c === 'indirim') degisen++;
      });
      // dükkan toplam satışını da kaydet
      var shopName = items[0].shop;
      var totalSales = extractShopSales();
      var salesMsg = '';
      if (totalSales != null) {
        var prevSnaps = (db.shops[shopName] || { snapshots: [] }).snapshots;
        var prevLast = prevSnaps.length ? prevSnaps[prevSnaps.length - 1] : null;
        upsertShop(db, shopName, totalSales);
        if (prevLast && prevLast.date !== todayISO() && totalSales > prevLast.totalSales) {
          salesMsg = ' — aradan geçen sürede ' + (totalSales - prevLast.totalSales) + ' satış yapmış!';
        } else {
          salesMsg = ' — toplam ' + fmtN(totalSales, 0) + ' satış kaydedildi';
        }
      }
      saveDB(db);
      toast(items.length + ' listing yakalandı (' + yeni + ' yeni, ' + degisen + ' fiyat değişimi)' + salesMsg);
    } else {
      toast('Bir listing ya da dükkan sayfasında kullan', '#A63A2E');
    }
  }

  function exportJSON() {
    var db = loadDB();
    var blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rakip-takip-' + todayISO() + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('JSON indirildi — bu dosya analiz paneline yüklemek için, elle okumak için değil.');
  }

  // ---------------- UI kur ----------------
  function buildUI() {
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    var box = document.createElement('div');
    box.id = 'rt-box';
    box.innerHTML =
      '<div id="rt-menu">' +
      '<button class="rt-primary" id="rt-capture">Bu sayfayı yakala</button>' +
      '<button id="rt-open">Rakip panelini aç</button>' +
      '<button id="rt-export">JSON dışa aktar</button>' +
      '<button id="rt-clear">Tüm veriyi sil</button>' +
      '</div>' +
      '<button id="rt-btn">◆ Rakip</button>' +
      '<div id="rt-toast"></div>';
    document.body.appendChild(box);

    var overlay = document.createElement('div');
    overlay.id = 'rt-overlay';
    overlay.innerHTML =
      '<div id="rt-panel">' +
      '<div id="rt-weave"></div>' +
      '<div id="rt-head"><div><h2>Rakip Takip Paneli</h2><div class="sub">Sol sekmelerden dükkan seç</div></div>' +
      '<button id="rt-close">Kapat ✕</button></div>' +
      '<div id="rt-layout"><nav id="rt-side"></nav><div id="rt-body"></div></div>' +
      '</div>';
    document.body.appendChild(overlay);

    document.getElementById('rt-btn').addEventListener('click', function () {
      var m = document.getElementById('rt-menu');
      m.style.display = m.style.display === 'block' ? 'none' : 'block';
    });
    document.getElementById('rt-capture').addEventListener('click', function () {
      document.getElementById('rt-menu').style.display = 'none';
      capture();
    });
    document.getElementById('rt-open').addEventListener('click', openPanel);
    document.getElementById('rt-export').addEventListener('click', exportJSON);
    document.getElementById('rt-clear').addEventListener('click', function () {
      if (confirm('Tüm rakip verisi silinsin mi?')) { saveDB({ listings: {} }); toast('Veri silindi'); }
    });
    document.getElementById('rt-close').addEventListener('click', function () {
      overlay.style.display = 'none';
    });
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.style.display = 'none';
    });
  }

  buildUI();
})();
