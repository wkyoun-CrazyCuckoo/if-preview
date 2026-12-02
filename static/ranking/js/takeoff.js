/*
 * Take-Off 공연 달력·검색. 날짜는 한국 시간 기준.
 * - 달력: 서버가 모든 공연 카드를 넣어 주고, 여기서는 날짜별로 골라 보여 준다.
 * - 검색: 서버가 찾아 20건씩 보내 준다(data-schedule="search").
 *   서버 없이 열리는 팀 공유 사이트(data-schedule="search-static")에서는 화면에 넣은 카드를 여기서 거른다.
 */
(function () {
  var root = document.querySelector("[data-schedule]");
  if (!root) return;
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  var mode = root.dataset.schedule;
  var list = root.querySelector("[data-results]");
  var empty = root.querySelector("[data-empty]");

  var shows = mode === "search" ? [] : Array.prototype.map.call(list.children, function (item) {
    return {
      item: item,
      dates: item.dataset.showDates.split(","),
      times: item.dataset.showTimes.split("|"),
      names: item.dataset.names.split("|"),
      text: squash(item.dataset.search)
    };
  });

  function squash(text) { return (text || "").replace(/\s+/g, "").toLowerCase(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayLabel(iso) {
    var d = new Date(iso + "T00:00:00Z");
    return (d.getUTCMonth() + 1) + "." + d.getUTCDate() + " (" + WEEK[d.getUTCDay()] + ")";
  }

  /* D-day 표시는 보는 날 기준(화면에 카드를 모두 넣은 달력·공유 사이트). */
  shows.forEach(function (s) {
    var next = s.dates.filter(function (d) { return d >= today; })[0];
    var tag = s.item.querySelector("[data-dday]");
    var days = next ? Math.round((Date.parse(next) - Date.parse(today)) / 86400000) : null;
    tag.textContent = next ? (days ? "D-" + days : "오늘") : "지난 공연";
    tag.classList.toggle("if-tag--selected", !!next);
  });

  /* 고른 공연만, 해당 날짜(순)로 보여 주고 카드의 날짜·시간을 그 날로 바꾼다. */
  function display(picked) {
    picked.sort(function (a, b) {
      return (a.show.dates[a.index] + a.show.times[a.index]).localeCompare(b.show.dates[b.index] + b.show.times[b.index]);
    });
    shows.forEach(function (s) { s.item.hidden = true; });
    picked.forEach(function (p) {
      var time = p.show.times[p.index];
      p.show.item.querySelector("[data-date-label]").textContent = dayLabel(p.show.dates[p.index]) + (time ? " " + time : "");
      p.show.item.hidden = false;
      list.appendChild(p.show.item);
    });
    empty.hidden = picked.length > 0;
  }

  /* ---------- 달력 ---------- */
  function calendar() {
    var box = root.querySelector("[data-cal]");
    var grid = root.querySelector("[data-cal-grid]");
    var label = root.querySelector("[data-cal-month]");
    var title = root.querySelector("[data-day-title]");
    var counts = {};
    shows.forEach(function (s) { s.dates.forEach(function (d) { counts[d] = (counts[d] || 0) + 1; }); });
    var all = Object.keys(counts).sort();
    /* 처음 고른 날: 주소의 #날짜 → 오늘 이후 첫 공연일 → 마지막 공연일 → 오늘 */
    var fromHash = /^#\d{4}-\d{2}-\d{2}$/.test(location.hash) ? location.hash.slice(1) : "";
    var selected = fromHash || all.filter(function (d) { return d >= today; })[0] || all[all.length - 1] || today;
    var year = Number(selected.slice(0, 4)), month = Number(selected.slice(5, 7));

    function renderList() {
      var picked = [];
      shows.forEach(function (s) {
        var index = s.dates.indexOf(selected);
        if (index !== -1) picked.push({ show: s, index: index });
      });
      display(picked);
      title.textContent = Number(selected.slice(0, 4)) + "년 " + dayLabel(selected) + " · 공연 " + picked.length + "개";
    }
    function renderMonth() {
      label.textContent = MONTHS[month - 1] + " " + year;
      var html = WEEK.map(function (w) { return '<span class="if-cal__dow">' + w + "</span>"; }).join("");
      var first = new Date(year, month - 1, 1).getDay();
      var days = new Date(year, month, 0).getDate();
      for (var i = 0; i < first; i++) html += '<span class="if-cal__blank"></span>';
      for (var d = 1; d <= days; d++) {
        var key = year + "-" + pad(month) + "-" + pad(d);
        var n = counts[key] || 0;
        var cls = "if-cal__day" + (key === today ? " is-today" : "") + (n ? " has-show" : "") +
          (n && key < today ? " is-past" : "") + (key === selected ? " is-selected" : "");
        html += '<button type="button" class="' + cls + '" data-day="' + key + '" aria-pressed="' + (key === selected) +
          '" aria-label="' + month + "월 " + d + "일 공연 " + n + '개">' + d +
          (n ? '<span class="if-cal__count" aria-hidden="true">' + n + "</span>" : "") + "</button>";
      }
      grid.innerHTML = html;
    }
    grid.addEventListener("click", function (e) {
      var button = e.target.closest("[data-day]");
      if (!button) return;
      selected = button.dataset.day;
      history.replaceState(null, "", "#" + selected);
      renderMonth(); renderList();
    });
    root.querySelector("[data-cal-prev]").addEventListener("click", function () {
      month -= 1; if (month < 1) { month = 12; year -= 1; } renderMonth();
    });
    root.querySelector("[data-cal-next]").addEventListener("click", function () {
      month += 1; if (month > 12) { month = 1; year += 1; } renderMonth();
    });
    box.hidden = false;
    renderMonth(); renderList();
  }

  /* 뮤지션 이름 추천 목록. lookup(입력값)은 {names, total}을 약속(Promise)으로 돌려준다. */
  function suggestions(input, onPick, lookup) {
    var box = root.querySelector("[data-suggest]");
    var ul = root.querySelector("[data-suggest-list]");
    var latest = 0, timer = null;

    function close() { latest += 1; clearTimeout(timer); ul.hidden = true; ul.textContent = ""; }
    function fill(result) {
      ul.textContent = "";
      result.names.forEach(function (name) {
        var li = document.createElement("li");
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = name;
        button.addEventListener("click", function () {
          input.value = name;
          close();
          input.focus();
          onPick();
        });
        li.appendChild(button);
        ul.appendChild(li);
      });
      if (result.total > result.names.length) {
        var more = document.createElement("li");
        more.className = "if-suggest__more";
        more.textContent = "외 " + (result.total - result.names.length) + "팀 · 더 입력해 주세요";
        ul.appendChild(more);
      }
      ul.hidden = !result.names.length;
    }
    input.addEventListener("input", function () {
      close();
      if (!squash(input.value)) return;
      var ticket = latest;
      timer = setTimeout(function () {
        lookup(input.value).then(function (result) { if (ticket === latest) fill(result); }).catch(function () {});
      }, mode === "search" ? 200 : 0);
    });
    box.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !ul.hidden) { e.preventDefault(); close(); input.focus(); return; }
      if (e.key === "Enter" && e.target === input) { close(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      var buttons = Array.prototype.slice.call(ul.querySelectorAll("button"));
      if (!buttons.length) return;
      e.preventDefault();
      var at = buttons.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
      if (at < 0) input.focus(); else buttons[Math.min(at, buttons.length - 1)].focus();
    });
    box.addEventListener("focusout", function (e) { if (!box.contains(e.relatedTarget)) setTimeout(function () {
      if (!box.contains(document.activeElement)) close();
    }, 150); });
    document.addEventListener("click", function (e) { if (!box.contains(e.target)) close(); });
    input.form.addEventListener("submit", close);  /* '찾기'를 누르면 추천 목록이 결과를 가리지 않게 닫는다 */
  }

  /* 팀 공유 사이트: 화면에 있는 카드의 이름에서 찾는다. */
  function localNames(value) {
    var q = squash(value), names = [];
    shows.forEach(function (s) { s.names.forEach(function (n) {
      if (squash(n).indexOf(q) !== -1 && names.indexOf(n) === -1) names.push(n);
    }); });
    names.sort(function (a, b) {
      return (squash(a).indexOf(q) ? 1 : 0) - (squash(b).indexOf(q) ? 1 : 0) || a.localeCompare(b, "ko");
    });
    if (names.length === 1 && squash(names[0]) === q) names = [];
    return Promise.resolve({ names: names.slice(0, 8), total: names.length });
  }

  /* 기간 단축 버튼: 지금 날짜 칸과 맞는 버튼에 색을 칠한다(날짜를 직접 바꾸면 풀린다). */
  function markRange(fields, actions) {
    var current = fields.to.value ? "" : fields.from.value === today ? "upcoming" : fields.from.value ? "" : "all";
    actions.querySelectorAll("[data-range]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.range === current));
    });
  }
  /* 단축 버튼은 기간만 바꾸고, 입력한 검색어는 그대로 둔다. */
  function rangeButtons(fields, actions, apply) {
    actions.addEventListener("click", function (e) {
      var button = e.target.closest("[data-range]");
      if (!button) return;
      fields.from.value = button.dataset.range === "all" ? "" : today;
      fields.to.value = "";
      apply();
    });
    actions.hidden = false;
  }

  /* ---------- 서버 검색 ---------- */
  function serverSearch() {
    var form = root.querySelector("[data-filter]");
    var actions = root.querySelector("[data-actions]");
    var count = root.querySelector("[data-count]");
    var more = root.querySelector("[data-more]");
    var hint = root.querySelector("[data-hint]");
    var fields = form.elements;
    var latest = 0, timer = null;

    function query(page) {
      var params = new URLSearchParams({ from: fields.from.value, to: fields.to.value, q: fields.q.value.trim() });
      if (page) { params.set("page", page); }
      return params.toString();
    }
    /* page가 있으면 다음 20건을 이어 붙이고, 없으면 처음부터 다시 찾는다. */
    function load(page) {
      var ticket = ++latest;
      var address = "?" + query(page);
      root.setAttribute("aria-busy", "true");
      fetch(address + "&partial=1", { headers: { "X-Requested-With": "fetch" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then(function (html) {
          if (ticket !== latest) return;  /* 더 새 검색이 있으면 늦게 온 결과는 버린다 */
          var found = new DOMParser().parseFromString(html, "text/html").querySelector("[data-fragment]");
          if (!page) list.textContent = "";
          Array.prototype.slice.call(found.querySelectorAll("li")).forEach(function (li) { list.appendChild(li); });
          count.textContent = found.dataset.message;
          empty.hidden = found.dataset.total !== "0";
          more.dataset.page = found.dataset.next;
          more.hidden = !found.dataset.next;
          more.href = "?" + query(found.dataset.next);
          if (!page) history.replaceState(null, "", address);
          root.removeAttribute("aria-busy");
        })
        .catch(function () {
          if (ticket !== latest) return;
          count.textContent = "검색하지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
          root.removeAttribute("aria-busy");
        });
    }
    function now() { clearTimeout(timer); markRange(fields, actions); hint.hidden = true; load(); }
    /* 입력이 잠깐 멈추면 찾는다. 한 글자는 Enter나 '찾기'를 눌렀을 때만 찾는다. */
    function later() {
      clearTimeout(timer);
      var length = squash(fields.q.value).length;
      hint.hidden = length !== 1;
      if (length === 1) return;
      timer = setTimeout(now, 300);
    }
    form.addEventListener("input", function (e) { if (e.target === fields.q) later(); });
    form.addEventListener("change", function (e) { if (e.target !== fields.q) now(); });
    form.addEventListener("submit", function (e) { e.preventDefault(); now(); });
    more.addEventListener("click", function (e) { e.preventDefault(); if (more.dataset.page) load(more.dataset.page); });
    suggestions(fields.q, now, function (value) {
      return fetch(root.dataset.names + "?" + new URLSearchParams({ q: value }))
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    });
    rangeButtons(fields, actions, now);
    markRange(fields, actions);
  }

  /* ---------- 팀 공유 사이트의 검색(서버 없음) ---------- */
  function staticSearch() {
    var form = root.querySelector("[data-filter]");
    var actions = root.querySelector("[data-actions]");
    var count = root.querySelector("[data-count]");
    var fields = form.elements;
    var params = new URLSearchParams(location.search);
    /* 처음에는 오늘부터. 주소에 조건이 있으면(상세 화면에서 뒤로 온 경우) 그대로 되살린다. */
    fields.from.value = params.has("from") ? params.get("from") : today;
    fields.to.value = params.get("to") || "";
    fields.q.value = params.get("q") || "";

    function apply() {
      var from = fields.from.value, to = fields.to.value, q = squash(fields.q.value).replace(/\|/g, "");
      var picked = [];
      shows.forEach(function (s) {
        if (q && s.text.indexOf(q) === -1) return;
        for (var i = 0; i < s.dates.length; i++) {
          if ((!from || s.dates[i] >= from) && (!to || s.dates[i] <= to)) {
            picked.push({ show: s, index: i });
            return;
          }
        }
      });
      display(picked);
      markRange(fields, actions);
      count.textContent = from && to && from > to ? "시작일이 끝일보다 늦습니다." : "찾은 공연 " + picked.length + "개";
      var next = new URLSearchParams({ from: from, to: to, q: fields.q.value });
      history.replaceState(null, "", "?" + next.toString());
    }
    suggestions(fields.q, apply, localNames);
    form.addEventListener("input", apply);
    form.addEventListener("submit", function (e) { e.preventDefault(); });
    rangeButtons(fields, actions, apply);
    form.hidden = false;
    apply();
  }

  if (mode === "calendar") calendar();
  else if (mode === "search") serverSearch();
  else staticSearch();
})();
