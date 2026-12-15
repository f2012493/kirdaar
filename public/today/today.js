// Today on Kirdaar: one character and one riddle per IST day, a daily streak, and a WhatsApp share.
// Everything stays on this device (localStorage "kirdaar:today"). Once a day it sends one count to
// /api/events: {e: "today_view", a: days since this device first came, s: streak}. No cookies, no ids.
(function () {
  "use strict";
  var KEY = "kirdaar:today", SITE = "https://kirdaar-studio.netlify.app/today/";
  var $ = function (id) { return document.getElementById(id); };
  var istDay = function (ms) { return new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10); };
  var daysBetween = function (a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400e3); };
  var load = function () { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  var save = function (s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  var send = function (body) {
    try { fetch("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }); } catch (e) {}
  };

  var now = Date.now(), today = istDay(now), tomorrow = istDay(now + 86400e3);

  fetch("/today/drops.json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(function (data) {
    var list = data.drops, n = list.length;
    var pick = function (day) { var i = daysBetween(data.start, day) % n; return list[i < 0 ? i + n : i]; };
    var d = pick(today), nx = pick(tomorrow);

    // Streak: a visit yesterday keeps it going, a gap starts it again at 1.
    var s = load();
    if (!s.first) s.first = today;
    if (s.last !== today) {
      s.streak = s.last === istDay(now - 86400e3) ? (s.streak || 0) + 1 : 1;
      s.best = Math.max(s.best || 0, s.streak);
      s.last = today;
      s.met = s.met || {};
      s.met[d.id] = 1;
      save(s);
      send({ e: "today_view", a: Math.max(0, daysBetween(s.first, today)), s: s.streak });
    }
    var met = Object.keys(s.met || {}).length;
    var total = Object.keys(list.reduce(function (o, x) { o[x.id] = 1; return o; }, {})).length;

    $("date").textContent = new Date(Date.parse(today)).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    $("art").src = "/art/" + d.id + "-480.webp";
    $("art").alt = d.name + ", as drawn by Kirdaar";
    $("name").textContent = d.name;
    $("line").textContent = "“" + d.line + "”";
    $("q").textContent = d.q;
    $("a").textContent = d.a;
    $("reveal").hidden = false;
    $("streak").hidden = false;
    $("streak").textContent = s.streak === 1 ? "Day 1" : s.streak + " days in a row";
    $("met").textContent = "You have met " + met + " of " + total + " legends." + (s.best > s.streak ? " Best streak: " + s.best + " days." : "");
    $("next").innerHTML = "Tomorrow: <b></b> drops by with a new one.";
    $("next").querySelector("b").textContent = nx.name;

    var msg = d.name + " asks: " + d.q + "\n\nAnswer here, and a new legend comes tomorrow: " + SITE;
    $("share").href = "https://wa.me/?text=" + encodeURIComponent(msg);
    // Sharing unlocks tomorrow's question early (the answer still waits for tomorrow).
    var unlock = function () {
      $("hint").hidden = true;
      $("early").hidden = false;
      $("eq").textContent = nx.name + " asks: " + nx.q;
    };
    $("share").addEventListener("click", function () {
      send({ e: "today_share" });
      if (s.unlocked !== today) { s.unlocked = today; save(s); send({ e: "today_unlock" }); }
      unlock();
    });
    if (s.unlocked === today) unlock();

    if (d.game) {
      $("play").hidden = false;
      $("play").href = d.game.href;
      $("play").textContent = "Play " + d.game.title + " (1 minute)";
      $("play").addEventListener("click", function () { send({ e: "today_play" }); });
    } else {
      $("play").hidden = false;
      $("play").href = "/cast/" + d.id + "/";
      $("play").textContent = "Meet " + d.name;
    }

    var shown = s.revealed === today;
    var reveal = function () {
      $("reveal").hidden = true;
      $("answered").hidden = false;
      if (s.revealed !== today) { s.revealed = today; save(s); send({ e: "today_reveal" }); }
    };
    $("reveal").addEventListener("click", reveal);
    if (shown) reveal();
  }).catch(function () {
    $("name").textContent = "Today's legend is running late";
    $("line").textContent = "Try again in a minute.";
  });
})();
