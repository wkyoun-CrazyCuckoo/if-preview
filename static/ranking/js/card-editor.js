/*
 * 커버형 공유 카드 편집 화면 (12-23).
 * 사진은 이 화면에서 옮기고 확대하며, 글자·로고는 서버가 그린 투명 조각을 겹치고 색을 입힌다(ranking/sharecard/film.py).
 * 팀 공유 사이트(서버 없음)에서도 같은 코드를 쓴다. 조각 주소만 파일·data: 주소로 바뀐다.
 * 팀 이름과 문구는 끌어서 옮긴다. 서로 겹치지 않게 밀어내고, 하단에 고정한 점수와 카드 밖으로는 못 나간다.
 * 꾸민 내용은 저장하지 않는다. 완성한 그림은 '이미지 저장'으로 받는다.
 */
(function () {
  "use strict";

  var MAX_ZOOM = 3;
  var BLUR_WARNING_ZOOM = 1.8;
  var BLOCKS = ["name", "phrase"];  // 옮길 수 있는 글자(위에서 아래 순서)
  var MIN_GAP = 24;   // 글자 덩어리 사이 최소 간격(카드 px)
  var SIDE = 36;      // 이름이 좌우로 갈 수 있는 끝
  var TOUCH_PAD = 24; // 글자를 잡을 때 여유

  // 투명 그림에서 글자가 있는 칸. 없으면 null
  function bounds(img) {
    var c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    var g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    var data = g.getImageData(0, 0, c.width, c.height).data;
    var left = c.width, right = -1, top = c.height, bottom = -1;
    for (var y = 0; y < c.height; y += 2) {
      for (var x = 0; x < c.width; x += 2) {
        if (data[(y * c.width + x) * 4 + 3] > 40) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          bottom = y;
        }
      }
    }
    return right < 0 ? null : { left: left, right: right + 2, top: top, bottom: bottom + 2 };
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error(url)); };
      img.src = url;
    });
  }

  function clamp(value, low, high) { return Math.min(high, Math.max(low, value)); }

  // 색상(0~360)·진하기(0~100)·밝기(0~100) → #rrggbb
  function toHex(h, s, l) {
    s /= 100; l /= 100;
    var a = s * Math.min(l, 1 - l);
    return "#" + [0, 8, 4].map(function (n) {
      var k = (n + h / 30) % 12;
      var v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return ("0" + Math.round(v * 255).toString(16)).slice(-2);
    }).join("");
  }

  function toHsl(hex) {
    var r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2, h = 0;
    if (d) {
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60;
    }
    return { h: h, s: d ? d / (1 - Math.abs(2 * l - 1)) * 100 : 0, l: l * 100 };
  }

  window.IFCardEditor = function (root, config, hooks) {
    var canvas = root.querySelector("[data-canvas]");
    var ctx = canvas.getContext("2d");
    var status = root.querySelector("[data-editor-status]");
    var zoomInput = root.querySelector("[data-zoom]");
    var reset = root.querySelector("[data-reset]");
    var reload = root.querySelector("[data-reload]");
    var list = root.querySelector("[data-photos]");
    var spectrum = root.querySelector("[data-spectrum]");
    var cross = root.querySelector("[data-cross]");
    var light = root.querySelector("[data-light]");
    var swatch = root.querySelector("[data-swatch]");
    var code = root.querySelector("[data-code]");
    var targetBox = root.querySelector("[data-color-targets]");
    var hideBox = root.querySelector("[data-hide]");
    var phraseBox = root.querySelector("[data-phrases]");
    if (!ctx || !canvas.toBlob) return null;

    var W = config.width;
    var kind = null;
    var cache = {};       // 주소 → 층 그림 약속
    var colors = {};      // 글자 층 → 고른 색(#rrggbb). 없으면 기본 색
    var colorTarget = config.colorTargets[0].key;
    var phrase = config.phrase;
    var hidden = [];      // 숨긴 지표
    var offsets = {};     // 크기 → {name: {x, y}, phrase: {x, y}}
    var target = "photo"; // 방향키로 옮길 것
    var shown = 0;        // 마지막 층 요청 번호
    var grain = null;
    var choice = config.photos.length ? config.photos[0] : null;
    var photo = null;     // 지금 배경 사진(Image)
    var wanted = 0;       // 마지막으로 고른 사진의 번호(늦게 도착한 이전 사진을 버림)
    var zoom = 1;         // 1 = 카드에 꽉 참
    var center = null;    // 카드 가운데에 놓인 사진 위의 점(비율). null이면 처음 위치
    var drawn = null;     // 지금 그린 크기의 층
    var exportTimer = null;

    function say(text) { status.textContent = text; }

    function height() { return config.kinds[kind].height; }

    function fillScale() { return Math.max(W / photo.naturalWidth, height() / photo.naturalHeight); }

    // 사진 전체가 보이는 축소 비율(1 이하)
    function minZoom() { return Math.min(W / photo.naturalWidth, height() / photo.naturalHeight) / fillScale(); }

    // 빈 곳이 생기지 않게(사진이 카드보다 작은 방향은 카드 밖으로 나가지 않게) 사진 위치를 정한다
    function place() {
      var H = height(), s = fillScale() * zoom;
      var w = photo.naturalWidth * s, h = photo.naturalHeight * s;
      var x = center ? W / 2 - center.x * w : (W - w) * config.focus[0];
      var y = center ? H / 2 - center.y * h : (H - h) * config.focus[1];
      return { x: clamp(x, Math.min(0, W - w), Math.max(0, W - w)), y: clamp(y, Math.min(0, H - h), Math.max(0, H - h)), w: w, h: h };
    }

    function moveBy(dx, dy) {
      if (!photo) return;
      var p = place();
      var x = clamp(p.x + dx, Math.min(0, W - p.w), Math.max(0, W - p.w));
      var y = clamp(p.y + dy, Math.min(0, height() - p.h), Math.max(0, height() - p.h));
      center = { x: (W / 2 - x) / p.w, y: (height() / 2 - y) / p.h };
      draw();
    }

    function setZoom(value) {
      if (!photo) return;
      var p = place();
      center = { x: (W / 2 - p.x) / p.w, y: (height() / 2 - p.y) / p.h };  // 가운데를 잡고 확대
      zoom = clamp(value, minZoom(), MAX_ZOOM);
      if (zoomInput) zoomInput.value = zoom;
      say(zoom > BLUR_WARNING_ZOOM ? "많이 확대하면 사진이 흐려질 수 있습니다." : "");
      draw();
    }

    function offsetsFor(k) {
      if (!offsets[k]) offsets[k] = { name: { x: 0, y: 0 }, phrase: { x: 0, y: 0 } };
      return offsets[k];
    }

    // 글자 덩어리를 옮긴다. 옮기는 덩어리가 위아래 덩어리를 밀고, 전체는 허용 범위 안에 머문다.
    function moveBlock(name, dx, dy) {
      var box = drawn.boxes[name];
      if (!box) return;
      var limit = config.kinds[kind], off = offsetsFor(kind);
      var present = BLOCKS.filter(function (b) { return drawn.boxes[b]; });
      var i = present.indexOf(name);
      function gap(a, b) {  // 처음 배치의 간격보다 좁게만 허용
        return Math.min(MIN_GAP, drawn.boxes[b].top - drawn.boxes[a].bottom);
      }
      if (name === "name") off.name.x = clamp(off.name.x + dx, Math.min(0, SIDE - box.left), Math.max(0, W - SIDE - box.right));

      var above = 0, below = 0, k;
      for (k = 0; k < i; k++) above += drawn.boxes[present[k]].bottom - drawn.boxes[present[k]].top + gap(present[k], present[k + 1]);
      for (k = i + 1; k < present.length; k++) below += drawn.boxes[present[k]].bottom - drawn.boxes[present[k]].top + gap(present[k - 1], present[k]);
      var low = Math.min(0, limit.top + above - box.top);
      var floor = limit.bottom, score = drawn.boxes.score, last = present[present.length - 1];
      if (score) floor = score.top - Math.min(MIN_GAP, score.top - drawn.boxes[last].bottom);  // 점수 자리 위까지만
      var high = Math.max(0, floor - below - box.bottom);
      off[name].y = clamp(off[name].y + dy, low, high);
      for (k = i - 1; k >= 0; k--) {
        var a = present[k], b = present[k + 1];
        off[a].y = Math.min(off[a].y, off[b].y + drawn.boxes[b].top - drawn.boxes[a].bottom - gap(a, b));
      }
      for (k = i + 1; k < present.length; k++) {
        var u = present[k - 1], v = present[k];
        off[v].y = Math.max(off[v].y, off[u].y - (drawn.boxes[v].top - drawn.boxes[u].bottom) + gap(u, v));
      }
      draw();
    }

    function hit(x, y) {
      if (!drawn) return "photo";
      var off = offsetsFor(kind);
      for (var i = BLOCKS.length - 1; i >= 0; i--) {
        var name = BLOCKS[i], box = drawn.boxes[name];
        if (box && x >= box.left + off[name].x - TOUCH_PAD && x <= box.right + off[name].x + TOUCH_PAD &&
            y >= box.top + off[name].y - TOUCH_PAD / 2 && y <= box.bottom + off[name].y + TOUCH_PAD / 2) return name;
      }
      return "photo";
    }

    function move(what, dx, dy) {
      if (what === "photo") moveBy(dx, dy);
      else if (drawn && drawn.kind === kind) moveBlock(what, dx, dy);
    }

    // 축소해서 빈 곳이 생기면 같은 사진을 흐리게 깔아 채운다
    function drawBlurred() {
      var H = height(), small = document.createElement("canvas");
      small.width = 36; small.height = Math.round(36 * H / W);
      var sctx = small.getContext("2d");
      var s = Math.max(small.width / photo.naturalWidth, small.height / photo.naturalHeight);
      var w = photo.naturalWidth * s, h = photo.naturalHeight * s;
      sctx.drawImage(photo, (small.width - w) / 2, (small.height - h) / 2, w, h);
      ctx.drawImage(small, 0, 0, W, H);
      ctx.fillStyle = "rgba(20,17,15,.35)";
      ctx.fillRect(0, 0, W, H);
    }

    function draw() {
      if (!drawn || drawn.kind !== kind) return;
      var H = height();
      if (canvas.height !== H) canvas.height = H;
      ctx.imageSmoothingQuality = "high";
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = config.background;
      ctx.fillRect(0, 0, W, H);
      if (photo) {
        var p = place();
        if (p.w < W - 1 || p.h < H - 1) drawBlurred();
        ctx.drawImage(photo, p.x, p.y, p.w, p.h);
      }
      var off = offsetsFor(kind);
      ctx.drawImage(drawn.vignette, 0, 0, W, H);
      ctx.drawImage(drawn.blocks.name, off.name.x, off.name.y);
      ctx.drawImage(drawn.blocks.phrase, off.phrase.x, off.phrase.y);
      ctx.drawImage(drawn.blocks.score, 0, 0);
      ctx.drawImage(drawn.band, 0, 0, W, H);
      ctx.font = config.dateSize + "px 'iF Card Date', serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#fff";
      ctx.fillText(today(), config.dateRight, config.kinds[kind].dateBaseline);
      if (grain) {
        ctx.globalCompositeOperation = "overlay";
        ctx.globalAlpha = config.grainOpacity;
        ctx.drawImage(grain, 0, 0, grain.naturalWidth, H, 0, 0, W, H);
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1;
      }
      scheduleExport();
    }

    // 저장·공유 버튼을 누르자마자 쓸 수 있게, 움직임이 멈추면 그림 파일을 만들어 둔다
    function scheduleExport() {
      var k = kind;
      clearTimeout(exportTimer);
      exportTimer = setTimeout(function () {
        if (k !== kind) return;
        try {
          canvas.toBlob(function (blob) {
            if (blob && k === kind) hooks.onImage(k, blob, config.filename + "-" + k + ".jpg");
          }, "image/jpeg", 0.92);
        } catch (e) {  // 폴더를 더블클릭으로 연 경우(file://)에는 그림을 저장할 수 없다
          hooks.onFail();
        }
      }, 250);
    }

    function layer(url) {
      if (!cache[url]) {
        cache[url] = loadImage(url).catch(function (e) { delete cache[url]; throw e; });
      }
      return cache[url];
    }

    // 조각의 모양(투명도)은 두고 색만 바꾼다
    function tint(img, value) {
      if (!value) return img;
      var c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      var g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = "source-in";
      g.fillStyle = value;
      g.fillRect(0, 0, c.width, c.height);
      return c;
    }

    function sheet(h) {
      var c = document.createElement("canvas");
      c.width = W; c.height = h;
      return c;
    }

    // 지금 고른 문구·색·숨긴 지표로, 카드 크기에 맞춘 글자 덩어리(name·phrase·score)를 만든다
    function compose(k, parts, phraseImg) {
      var size = config.kinds[k], made = {};
      ["name", "phrase", "score"].forEach(function (block) { made[block] = sheet(size.height); });
      made.name.getContext("2d").drawImage(tint(parts.name, colors.name), 0, size.shift);
      if (phraseImg) made.phrase.getContext("2d").drawImage(tint(phraseImg, colors.phrase), 0, size.shift);
      var g = made.score.getContext("2d");
      g.drawImage(parts.score, 0, size.shift);
      g.drawImage(tint(parts["score-label"], colors.score), 0, size.shift);
      config.indicators.filter(function (i) { return hidden.indexOf(i.key) < 0; }).forEach(function (item, n) {
        g.drawImage(parts["rest-" + item.key], n * config.restStep, size.shift);
        g.drawImage(tint(parts["rest-" + item.key + "-label"], colors.score), n * config.restStep, size.shift);
      });
      return made;
    }

    // 로고 띠의 날짜는 카드를 만드는 오늘
    function today() {
      var d = new Date(), two = function (n) { return ("0" + n).slice(-2); };
      return d.getFullYear() + ". " + two(d.getMonth() + 1) + ". " + two(d.getDate());
    }

    function loadDateFont() {
      if (!window.FontFace || !document.fonts) return Promise.resolve();
      var face = new FontFace("iF Card Date", "url(" + config.dateFont + ")");
      return face.load().then(function (f) { document.fonts.add(f); }).catch(function () {});
    }
    var dateFont = loadDateFont();

    function show(next) {
      kind = next;
      var number = ++shown;
      var size = config.kinds[next];
      var names = Object.keys(config.parts);
      var first = !drawn;
      if (!drawn || drawn.kind !== next) say("카드를 그리는 중입니다. 잠시만 기다려 주세요…");
      var wanted = names.map(function (name) { return config.parts[name]; })
        .concat([size.vignette, size.band, config.grain]);
      if (phrase >= 0) wanted.push(config.phraseParts[phrase]);
      Promise.all([Promise.all(wanted.map(layer)), dateFont]).then(function (result) {
        if (number !== shown) return;
        var images = result[0], parts = {};
        names.forEach(function (name, i) { parts[name] = images[i]; });
        var made = { kind: next, vignette: images[names.length], band: images[names.length + 1], boxes: {} };
        grain = images[names.length + 2];
        made.blocks = compose(next, parts, phrase >= 0 ? images[names.length + 3] : null);
        BLOCKS.concat("score").forEach(function (name) { made.boxes[name] = bounds(made.blocks[name]); });
        drawn = made;
        say("");
        if (photo) {
          zoom = clamp(zoom, minZoom(), MAX_ZOOM);
          if (zoomInput) { zoomInput.min = minZoom(); zoomInput.value = zoom; }
        }
        BLOCKS.forEach(function (name) { moveBlock(name, 0, 0); });  // 내용이 바뀌어도 범위 안에
        draw();
        if (choice && !photo) pick(choice);
      }).catch(function () {
        if (number !== shown) return;
        if (first) hooks.onFail();
        else say("바꾼 내용을 불러오지 못했습니다. 다시 눌러 주세요.");
      });
    }

    function pick(next) {
      var number = ++wanted;
      choice = next;
      if (list) {
        Array.prototype.forEach.call(list.children, function (b) {
          b.setAttribute("aria-pressed", String(b.dataset.key === next.key));
        });
      }
      say("사진을 불러오는 중입니다…");
      loadImage(next.url).then(function (img) {
        if (number !== wanted) return;
        photo = img;
        zoom = 1;
        center = null;
        say("");
        if (zoomInput) { zoomInput.min = minZoom(); zoomInput.value = zoom; }
        draw();
      }).catch(function () {
        if (number !== wanted) return;
        say("이 사진은 불러오지 못했습니다. 다른 사진을 골라 주세요.");
        if (reload) { list.hidden = false; reload.setAttribute("aria-expanded", "true"); }
      });
    }

    // 끌기(한 손가락·마우스)와 두 손가락 확대
    var pointers = {};
    function points() { return Object.keys(pointers).map(function (id) { return pointers[id]; }); }
    function spread(list2) { return Math.hypot(list2[0].x - list2[1].x, list2[0].y - list2[1].y); }

    canvas.addEventListener("pointerdown", function (e) {
      var rect = canvas.getBoundingClientRect(), ratio = W / rect.width;
      if (!points().length) target = hit((e.clientX - rect.left) * ratio, (e.clientY - rect.top) * ratio);
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", function (e) {
      var last = pointers[e.pointerId];
      if (!last) return;
      var before = points();
      var oldSpread = before.length === 2 ? spread(before) : 0;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ratio = W / canvas.getBoundingClientRect().width;
      if (before.length === 1) move(target, (e.clientX - last.x) * ratio, (e.clientY - last.y) * ratio);
      else if (oldSpread > 0) setZoom(zoom * spread(points()) / oldSpread);
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (name) {
      canvas.addEventListener(name, function (e) { delete pointers[e.pointerId]; });
    });
    canvas.addEventListener("keydown", function (e) {
      var step = { ArrowLeft: [-30, 0], ArrowRight: [30, 0], ArrowUp: [0, -30], ArrowDown: [0, 30] }[e.key];
      if (!step) return;
      e.preventDefault();
      move(target, step[0], step[1]);
    });

    if (zoomInput) zoomInput.addEventListener("input", function () { setZoom(Number(zoomInput.value)); });
    if (reset) {
      reset.addEventListener("click", function () {
        zoom = 1;
        center = null;
        offsets = {};
        target = "photo";
        colors = {};
        colorTarget = config.colorTargets[0].key;
        phrase = config.phrase;
        hidden = [];
        paintChoices();
        if (zoomInput) zoomInput.value = 1;
        say("");
        show(kind);
        if (photo && choice !== config.photos[0]) pick(config.photos[0]);
      });
    }

    function paintChoices() {
      var current = colors[colorTarget] || config.colorTargets.filter(function (t) { return t.key === colorTarget; })[0].value;
      Array.prototype.forEach.call(targetBox.children, function (b) { b.setAttribute("aria-pressed", String(b.dataset.target === colorTarget)); });
      if (toHex(picked.h, picked.s, picked.l) !== current) picked = toHsl(current);
      paintColor(current);
      Array.prototype.forEach.call(phraseBox.children, function (b) { b.setAttribute("aria-pressed", String(Number(b.dataset.phrase) === phrase)); });
      Array.prototype.forEach.call(hideBox.querySelectorAll("input"), function (i) { i.checked = hidden.indexOf(i.value) >= 0; });
    }

    function setColor(value) {
      colors[colorTarget] = value;
      paintChoices();
      show(kind);
    }
    config.colorTargets.forEach(function (item) {
      var button = document.createElement("button");
      button.type = "button";
      button.dataset.target = item.key;
      button.textContent = item.label;
      button.addEventListener("click", function () { colorTarget = item.key; paintChoices(); });
      targetBox.appendChild(button);
    });

    // 색 팔레트: 좌우는 색, 위아래는 진하기. 밝기는 아래 막대(양끝이 검정과 흰색).
    // 누르고 있는 동안에는 표시만 바꾸고, 손을 떼면 카드를 다시 그린다.
    var picked = { h: 0, s: 0, l: 50 };
    function paintColor(hex) {
      cross.style.left = picked.h / 3.6 + "%";
      cross.style.top = (100 - picked.s) + "%";
      light.value = Math.round(picked.l);
      var mid = toHex(picked.h, picked.s, 50);
      light.style.background = "linear-gradient(to right, #000, " + mid + ", #fff)";
      swatch.style.background = hex;
      code.textContent = hex.toUpperCase();
      spectrum.setAttribute("aria-valuenow", String(Math.round(picked.h)));
      spectrum.setAttribute("aria-valuetext", hex);
    }
    function preview() { paintColor(toHex(picked.h, picked.s, picked.l)); }
    function apply() { setColor(toHex(picked.h, picked.s, picked.l)); }
    function readSpectrum(e) {
      var rect = spectrum.getBoundingClientRect();
      picked.h = clamp((e.clientX - rect.left) / rect.width, 0, 1) * 360;
      picked.s = (1 - clamp((e.clientY - rect.top) / rect.height, 0, 1)) * 100;
      if (picked.l < 20 || picked.l > 80) picked.l = 50;  // 거의 검정·흰색이면 고른 색이 보이게
      preview();
    }
    var picking = false;
    spectrum.addEventListener("pointerdown", function (e) {
      picking = true;
      if (spectrum.setPointerCapture) spectrum.setPointerCapture(e.pointerId);
      readSpectrum(e);
    });
    spectrum.addEventListener("pointermove", function (e) { if (picking) readSpectrum(e); });
    spectrum.addEventListener("pointerup", function () { if (picking) { picking = false; apply(); } });
    spectrum.addEventListener("pointercancel", function () { picking = false; paintChoices(); });
    spectrum.addEventListener("keydown", function (e) {
      var step = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
      if (!step) return;
      e.preventDefault();
      picked.h = clamp(picked.h + step[0], 0, 360);
      picked.s = clamp(picked.s + step[1], 0, 100);
      apply();
    });
    light.addEventListener("input", function () { picked.l = Number(light.value); preview(); });
    light.addEventListener("change", apply);
    ["문구 없음"].concat(config.phrases).forEach(function (text, i) {
      var button = document.createElement("button");
      button.type = "button";
      button.dataset.phrase = i - 1;
      button.textContent = text;
      button.addEventListener("click", function () { phrase = i - 1; paintChoices(); show(kind); });
      phraseBox.appendChild(button);
    });
    config.indicators.forEach(function (item) {
      var label = document.createElement("label");
      var input = document.createElement("input");
      input.type = "checkbox";
      input.value = item.key;
      input.addEventListener("change", function () {
        hidden = hidden.filter(function (k) { return k !== item.key; });
        if (input.checked) hidden.push(item.key);
        show(kind);
      });
      label.appendChild(input);
      label.appendChild(document.createTextNode(item.label + " " + item.score + " 숨기기"));
      hideBox.appendChild(label);
    });
    paintChoices();

    var tabs = root.querySelectorAll("[data-tab]");
    Array.prototype.forEach.call(tabs, function (tab) {
      tab.addEventListener("click", function () {
        Array.prototype.forEach.call(tabs, function (t) { t.setAttribute("aria-pressed", String(t === tab)); });
        Array.prototype.forEach.call(root.querySelectorAll("[data-panel]"), function (p) { p.hidden = p.dataset.panel !== tab.dataset.tab; });
      });
    });
    if (reload) {
      config.photos.forEach(function (item) {
        var button = document.createElement("button");
        var img = document.createElement("img");
        button.type = "button";
        button.dataset.key = item.key;
        button.setAttribute("aria-pressed", String(item === choice));
        img.src = item.thumb;
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        button.appendChild(img);
        button.appendChild(document.createTextNode(item.label));
        button.addEventListener("click", function () { pick(item); });
        list.appendChild(button);
      });
      reload.addEventListener("click", function () {
        list.hidden = !list.hidden;
        reload.setAttribute("aria-expanded", String(!list.hidden));
      });
    }

    return { show: show };
  };
})();
