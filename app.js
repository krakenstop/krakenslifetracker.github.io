import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  set
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyAajYM26ZQE7Z-42tDn-bp3voyEyluiOAc",
  authDomain: "lifetracker-138bb.firebaseapp.com",
  databaseURL: "https://lifetracker-138bb-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "lifetracker-138bb",
  storageBucket: "lifetracker-138bb.firebasestorage.app",
  messagingSenderId: "167412940392",
  appId: "1:167412940392:web:d6b14af79a4e4cab9f45dd"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

// Регистрация Service Worker
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// Загрузка локальной базы продуктов
let foodDB = [];
fetch("./foods.json?v=6")
  .then((r) => r.json())
  .then((data) => {
    if (Array.isArray(data)) foodDB = data;
  })
  .catch(() => {});

// Ключи локального кэша для мгновенного старта без мигания формы входа
const AUTH_FLAG_KEY = "lifeos_logged_in";
const STATE_CACHE_KEY = "lifeos_state_cache";

let currentUser = null;
let userDataRef = null;
let noteSaveTimer = null;
let timerInterval = null;
let timerSeconds = 90;
let timerRunning = false;

// Скрытие Splash Screen
let splashHidden = false;
function hideSplash() {
  if (splashHidden) return;
  splashHidden = true;
  const el = document.getElementById("splash-screen");
  if (!el) return;
  el.classList.add("hide");
  setTimeout(() => el.remove(), 400);
}

const todayKey = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const defaultState = () => ({
  settings: {
    calGoal: 2200,
    pGoal: 150,
    fGoal: 70,
    cGoal: 220
  },
  habits: [
    { id: "h1", title: "Вода 2 л", type: "check", target: 1, unit: "" },
    { id: "h2", title: "Тренировка / активность", type: "check", target: 1, unit: "" },
    { id: "h3", title: "Чтение", type: "counter", target: 20, unit: "стр." }
  ],
  goals: [],
  foodTemplates: [
    { id: "t1", name: "Куриная грудка (100 г)", cal: 113, p: 23, f: 2, c: 0 },
    { id: "t2", name: "Гречка варёная (150 г)", cal: 165, p: 6, f: 2, c: 31 },
    { id: "t3", name: "Рис варёный (150 г)", cal: 195, p: 4, f: 1, c: 42 },
    { id: "t4", name: "Чечевица варёная (150 г)", cal: 174, p: 13, f: 1, c: 30 },
    { id: "t5", name: "Яйцо варёное (1 шт)", cal: 78, p: 6, f: 5, c: 1 }
  ],
  weights: [],
  workouts: [],
  days: {}
});

function normalizeState(val) {
  const def = defaultState();
  if (!val) return def;
  return {
    settings: { ...def.settings, ...(val.settings || {}) },
    habits: Array.isArray(val.habits) ? val.habits : Object.values(val.habits || {}),
    goals: Array.isArray(val.goals) ? val.goals : Object.values(val.goals || {}),
    foodTemplates: Array.isArray(val.foodTemplates)
      ? val.foodTemplates
      : Object.values(val.foodTemplates || def.foodTemplates),
    weights: Array.isArray(val.weights) ? val.weights : Object.values(val.weights || {}),
    workouts: Array.isArray(val.workouts) ? val.workouts : Object.values(val.workouts || {}),
    days: val.days || {}
  };
}

function loadCachedState() {
  try {
    const raw = localStorage.getItem(STATE_CACHE_KEY);
    return raw ? normalizeState(JSON.parse(raw)) : defaultState();
  } catch {
    return defaultState();
  }
}

function saveStateCache() {
  try {
    localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(state));
  } catch {}
}

let state = loadCachedState();

// DOM
const $ = (id) => document.getElementById(id);
const authScreen = $("auth-screen");
const appEl = $("app");
const loginForm = $("login-form");
const authError = $("auth-error");
const loginBtn = $("login-btn");

// Точечная анимация pop только для конкретного элемента
function triggerPop(el) {
  if (!el) return;
  el.classList.remove("pop");
  void el.offsetWidth;
  el.classList.add("pop");
}

// Тема
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("lifeos_theme", theme);
  const meta = $("theme-color-meta");
  if (meta) meta.setAttribute("content", theme === "dark" ? "#000000" : "#f2f2f7");
  const icon = $("theme-icon");
  if (icon) {
    icon.innerHTML = theme === "dark"
      ? `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`
      : `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`;
  }
}

applyTheme(localStorage.getItem("lifeos_theme") || "dark");
$("theme-toggle").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme");
  applyTheme(cur === "dark" ? "light" : "dark");
});

// Дата в шапке
function updateHeaderDate() {
  const opts = { weekday: "short", day: "numeric", month: "long" };
  $("header-date").textContent = new Date().toLocaleDateString("ru-RU", opts);
}
updateHeaderDate();

// Мгновенный показ приложения, если уже были залогинены
if (localStorage.getItem(AUTH_FLAG_KEY) === "1") {
  authScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
  renderAll();
  setTimeout(hideSplash, 380);
}

// Страховочный таймер, чтобы сплэш гарантированно скрылся
setTimeout(hideSplash, 2200);

// Авторизация
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  authError.textContent = "";
  loginBtn.disabled = true;
  loginBtn.textContent = "Вход...";
  try {
    await signInWithEmailAndPassword(
      auth,
      $("login-email").value.trim(),
      $("login-password").value
    );
  } catch (err) {
    authError.textContent = "Неверный email или пароль";
    console.error(err);
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "Войти";
  }
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (user) {
    localStorage.setItem(AUTH_FLAG_KEY, "1");
    authScreen.classList.add("hidden");
    appEl.classList.remove("hidden");
    userDataRef = ref(db, `users/${user.uid}`);
    onValue(userDataRef, (snapshot) => {
      const val = snapshot.val();
      if (val) {
        state = normalizeState(val);
        saveStateCache();
      } else {
        state = defaultState();
        saveState();
      }
      renderAll();
      hideSplash();
    });
  } else {
    localStorage.removeItem(AUTH_FLAG_KEY);
    localStorage.removeItem(STATE_CACHE_KEY);
    appEl.classList.add("hidden");
    authScreen.classList.remove("hidden");
    userDataRef = null;
    hideSplash();
  }
});

function saveState() {
  saveStateCache();
  if (!userDataRef) return;
  set(userDataRef, state).catch((err) => console.error("Ошибка сохранения:", err));
}

function getDay(key = todayKey()) {
  if (!state.days[key]) {
    state.days[key] = { habits: {}, foods: [], note: "", energy: 0 };
  }
  const d = state.days[key];
  if (!d.habits) d.habits = {};
  if (!d.foods) d.foods = [];
  if (!Array.isArray(d.foods)) d.foods = Object.values(d.foods);
  return d;
}

// Навигация по вкладкам
const tabTitles = {
  today: "Сегодня",
  food: "Питание",
  habits: "Цели",
  sport: "Спорт"
};

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    if (btn.classList.contains("active")) return;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
    btn.classList.add("active");
    $(`tab-${tab}`).classList.add("active");
    $("page-title").textContent = tabTitles[tab] || "LifeOS";
  });
});

// Bottom Sheet
const sheet = $("sheet");
const sheetBackdrop = $("sheet-backdrop");
const sheetTitle = $("sheet-title");
const sheetBody = $("sheet-body");

function openSheet(title, html, onReady) {
  sheetTitle.textContent = title;
  sheetBody.innerHTML = html;
  sheetBackdrop.classList.add("open");
  sheet.classList.add("open");
  if (onReady) onReady(sheetBody);
}

function closeSheet() {
  sheet.classList.remove("open");
  sheetBackdrop.classList.remove("open");
  setTimeout(() => {
    if (!sheet.classList.contains("open")) {
      sheetBody.innerHTML = "";
    }
  }, 300);
}

$("sheet-close").addEventListener("click", closeSheet);
sheetBackdrop.addEventListener("click", closeSheet);

// Рендер всего
function renderAll() {
  renderToday();
  renderFood();
  renderHabitsAndGoals();
  renderSport();
}

function calcFoodTotals(day) {
  return (day.foods || []).reduce(
    (acc, item) => ({
      cal: acc.cal + (Number(item.cal) || 0),
      p: acc.p + (Number(item.p) || 0),
      f: acc.f + (Number(item.f) || 0),
      c: acc.c + (Number(item.c) || 0)
    }),
    { cal: 0, p: 0, f: 0, c: 0 }
  );
}

// 1. СЕГОДНЯ
function renderToday() {
  const day = getDay();
  const totals = calcFoodTotals(day);
  const goal = state.settings.calGoal || 2200;

  $("today-cal-val").textContent = Math.round(totals.cal);
  $("today-cal-goal").textContent = `из ${goal} ккал`;

  const circumference = 213.6;
  const pct = Math.min(1, totals.cal / goal);
  $("today-cal-ring").style.strokeDashoffset = circumference * (1 - pct);

  // Вес
  const sortedW = [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
  if (sortedW.length > 0) {
    const last = sortedW[sortedW.length - 1];
    $("today-weight-val").textContent = last.val;
    if (sortedW.length > 1) {
      const prev = sortedW[sortedW.length - 2];
      const diff = (last.val - prev.val).toFixed(1);
      $("today-weight-diff").textContent = `${diff > 0 ? "+" : ""}${diff} кг к прошлому`;
    } else {
      $("today-weight-diff").textContent = `Замер от ${last.date}`;
    }
  } else {
    $("today-weight-val").textContent = "—";
    $("today-weight-diff").textContent = "Нажми, чтобы записать";
  }

  // Привычки на сегодня
  const list = $("today-habits-list");
  if (!state.habits.length) {
    list.innerHTML = `<div class="card empty-state">Пока нет привычек. Нажми «+ Добавить».</div>`;
  } else {
    list.innerHTML = state.habits
      .map((h) => {
        const cur = Number(day.habits[h.id]) || 0;
        const done = h.type === "check" ? cur >= 1 : cur >= (h.target || 1);
        const sub =
          h.type === "counter"
            ? `${cur} / ${h.target} ${h.unit || ""}`
            : done
            ? "Выполнено"
            : "Не выполнено";
        return `
        <div class="item-row">
          <div class="item-main">
            <button class="check-circle ${done ? "done" : ""}" data-habit-toggle="${h.id}">✓</button>
            <div>
              <div class="item-title ${done ? "done" : ""}">${escapeHtml(h.title)}</div>
              <div class="item-sub">${escapeHtml(sub)}</div>
            </div>
          </div>
          ${
            h.type === "counter"
              ? `<button class="btn-secondary small-btn" data-habit-inc="${h.id}">+1</button>`
              : ""
          }
        </div>`;
      })
      .join("");

    list.querySelectorAll("[data-habit-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.habitToggle;
        const h = state.habits.find((x) => x.id === id);
        const d = getDay();
        if (!h) return;
        const cur = Number(d.habits[id]) || 0;
        const target = h.type === "check" ? 1 : h.target || 1;
        d.habits[id] = cur >= target ? 0 : target;
        saveState();
        renderAll();
        const newBtn = list.querySelector(`[data-habit-toggle="${id}"]`);
        triggerPop(newBtn);
      });
    });

    list.querySelectorAll("[data-habit-inc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.habitInc;
        const h = state.habits.find((x) => x.id === id);
        const d = getDay();
        const prev = Number(d.habits[id]) || 0;
        const next = prev + 1;
        d.habits[id] = next;
        saveState();
        renderAll();
        if (h && prev < (h.target || 1) && next >= (h.target || 1)) {
          const newCheck = list.querySelector(`[data-habit-toggle="${id}"]`);
          triggerPop(newCheck);
        }
      });
    });
  }

  // Заметка и энергия
  const noteEl = $("today-note");
  if (document.activeElement !== noteEl) {
    noteEl.value = day.note || "";
  }
  document.querySelectorAll("#energy-pills button").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.val) === Number(day.energy));
  });
}

$("today-note").addEventListener("input", (e) => {
  const d = getDay();
  d.note = e.target.value;
  $("note-status").textContent = "Сохранение...";
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => {
    saveState();
    $("note-status").textContent = "Сохранено";
  }, 600);
});

document.querySelectorAll("#energy-pills button").forEach((b) => {
  b.addEventListener("click", () => {
    const val = Number(b.dataset.val);
    const d = getDay();
    d.energy = val;
    document.querySelectorAll("#energy-pills button").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.val) === val);
    });
    triggerPop(b);
    saveState();
  });
});

$("today-cal-card").addEventListener("click", () => {
  document.querySelector('.tab-btn[data-tab="food"]').click();
});

$("today-weight-card").addEventListener("click", () => {
  const sortedW = [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
  const lastVal = sortedW.length ? sortedW[sortedW.length - 1].val : "";
  openSheet(
    "Записать вес",
    `
    <input type="number" step="0.1" id="w-input" placeholder="Например: 89.2" value="${lastVal}" />
    <button class="btn-primary" id="w-save">Сохранить</button>
    `,
    (body) => {
      body.querySelector("#w-save").addEventListener("click", () => {
        const val = parseFloat(body.querySelector("#w-input").value);
        if (!val) return;
        const tk = todayKey();
        const existing = state.weights.find((x) => x.date === tk);
        if (existing) existing.val = val;
        else state.weights.push({ date: tk, val });
        saveState();
        closeSheet();
        renderToday();
      });
    }
  );
});

// 2. ПИТАНИЕ
function renderFood() {
  const day = getDay();
  const totals = calcFoodTotals(day);
  const s = state.settings;

  $("food-cal-total").textContent = Math.round(totals.cal);
  $("food-cal-goal-label").textContent = `/ ${s.calGoal} ккал`;

  $("food-p-val").textContent = `${Math.round(totals.p)} г`;
  $("food-f-val").textContent = `${Math.round(totals.f)} г`;
  $("food-c-val").textContent = `${Math.round(totals.c)} г`;

  $("food-p-bar").style.width = `${Math.min(100, (totals.p / (s.pGoal || 150)) * 100)}%`;
  $("food-f-bar").style.width = `${Math.min(100, (totals.f / (s.fGoal || 70)) * 100)}%`;
  $("food-c-bar").style.width = `${Math.min(100, (totals.c / (s.cGoal || 220)) * 100)}%`;

  // Шаблоны
  const tplEl = $("food-templates-list");
  tplEl.innerHTML = state.foodTemplates
    .map(
      (t) => `
      <div class="chip" data-add-tpl="${t.id}">
        <strong>${escapeHtml(t.name)}</strong>
        <span class="muted">${t.cal} ккал · Б${t.p} Ж${t.f} У${t.c}</span>
      </div>`
    )
    .join("");

  tplEl.querySelectorAll("[data-add-tpl]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const t = state.foodTemplates.find((x) => x.id === chip.dataset.addTpl);
      if (!t) return;
      const d = getDay();
      d.foods.push({
        id: "f" + Date.now(),
        name: t.name,
        cal: t.cal,
        p: t.p,
        f: t.f,
        c: t.c
      });
      saveState();
      renderAll();
    });
  });

  // Дневник за день
  const logEl = $("food-log-list");
  if (!day.foods.length) {
    logEl.innerHTML = `<div class="card empty-state">Сегодня пока ничего не записано.</div>`;
  } else {
    logEl.innerHTML = day.foods
      .map(
        (f) => `
        <div class="item-row">
          <div class="item-main">
            <div>
              <div class="item-title">${escapeHtml(f.name)}</div>
              <div class="item-sub">${Math.round(f.cal)} ккал · Б ${Math.round(f.p || 0)} / Ж ${Math.round(f.f || 0)} / У ${Math.round(f.c || 0)}</div>
            </div>
          </div>
          <button class="btn-secondary small-btn" data-del-food="${f.id}">✕</button>
        </div>`
      )
      .join("");

    logEl.querySelectorAll("[data-del-food]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = getDay();
        d.foods = d.foods.filter((x) => x.id !== btn.dataset.delFood);
        saveState();
        renderAll();
      });
    });
  }
}

// Шторка добавления еды с живым поиском по foods.json + Open Food Facts
$("open-add-food-btn").addEventListener("click", () => {
  let selectedItem = null;

  openSheet(
    "Добавить еду",
    `
    <input type="text" id="food-search" placeholder="Поиск: яйцо, гречка, грудка..." autocomplete="off" />
    <div id="food-results" class="food-results"></div>
    <button class="btn-secondary small-btn hidden" id="off-search-btn">Искать в сети (Open Food Facts)</button>

    <div id="food-selected-box" class="food-calc-box hidden">
      <div id="food-selected-name" style="font-weight:600; font-size:15px;"></div>
      <div class="form-row">
        <div>
          <label class="muted small" id="food-qty-label">Вес (г)</label>
          <input type="number" id="food-qty" value="100" min="1" step="any" />
        </div>
        <div>
          <label class="muted small">Единица</label>
          <select id="food-unit">
            <option value="g">граммы</option>
            <option value="pcs">шт.</option>
          </select>
        </div>
      </div>
      <div class="food-calc-preview">
        <strong id="calc-cal">0 ккал</strong>
        <span class="muted" id="calc-macro">Б 0 / Ж 0 / У 0</span>
      </div>
      <button class="btn-primary" id="food-add-selected">Добавить в дневник</button>
    </div>

    <div class="muted small" style="text-align:center; margin-top:4px;">или ввести вручную</div>
    <input type="text" id="f-name" placeholder="Название" />
    <input type="number" id="f-cal" placeholder="Калории (ккал)" />
    <div class="form-row-3">
      <input type="number" id="f-p" placeholder="Б (г)" />
      <input type="number" id="f-f" placeholder="Ж (г)" />
      <input type="number" id="f-c" placeholder="У (г)" />
    </div>
    <button class="btn-secondary" id="f-save">Добавить вручную</button>
    `,
    (body) => {
      const searchEl = body.querySelector("#food-search");
      const resultsEl = body.querySelector("#food-results");
      const offBtn = body.querySelector("#off-search-btn");
      const selBox = body.querySelector("#food-selected-box");
      const selName = body.querySelector("#food-selected-name");
      const qtyEl = body.querySelector("#food-qty");
      const qtyLabel = body.querySelector("#food-qty-label");
      const unitEl = body.querySelector("#food-unit");
      const calcCal = body.querySelector("#calc-cal");
      const calcMacro = body.querySelector("#calc-macro");

      function updateCalc() {
        if (!selectedItem) return;
        const qty = parseFloat(qtyEl.value) || 0;
        const unit = unitEl.value;
        let grams = qty;
        if (unit === "pcs") {
          const pw = selectedItem.pieceWeight || 100;
          grams = qty * pw;
          qtyLabel.textContent = `Количество (1 шт ≈ ${pw} г)`;
        } else {
          qtyLabel.textContent = "Вес (г)";
        }
        const factor = grams / 100;
        const cal = Math.round((selectedItem.cal || 0) * factor);
        const p = Math.round((selectedItem.p || 0) * factor);
        const f = Math.round((selectedItem.f || 0) * factor);
        const c = Math.round((selectedItem.c || 0) * factor);
        calcCal.textContent = `${cal} ккал`;
        calcMacro.textContent = `Б ${p} / Ж ${f} / У ${c}`;
      }

      function selectProduct(item) {
        selectedItem = item;
        selName.textContent = item.name;
        if (item.unit === "pcs" && item.pieceWeight) {
          unitEl.value = "pcs";
          qtyEl.value = item.default || 1;
        } else {
          unitEl.value = "g";
          qtyEl.value = item.default || 100;
        }
        selBox.classList.remove("hidden");
        resultsEl.innerHTML = "";
        offBtn.classList.add("hidden");
        updateCalc();
      }

      function renderResults(items) {
        if (!items.length) {
          resultsEl.innerHTML = `<div class="muted small" style="padding:6px 2px;">В локальной базе не найдено. Попробуй поиск в сети.</div>`;
          return;
        }
        resultsEl.innerHTML = items
          .slice(0, 12)
          .map(
            (item, i) => `
            <button type="button" class="food-result-item" data-idx="${i}">
              <div>
                <div class="food-result-name">${escapeHtml(item.name)}</div>
                <div class="food-result-meta">на 100 г: ${Math.round(item.cal)} ккал · Б${item.p} Ж${item.f} У${item.c}</div>
              </div>
              <span class="muted small">+</span>
            </button>`
          )
          .join("");

        resultsEl.querySelectorAll("[data-idx]").forEach((btn) => {
          btn.addEventListener("click", () => {
            selectProduct(items[Number(btn.dataset.idx)]);
          });
        });
      }

      searchEl.addEventListener("input", () => {
        const q = searchEl.value.trim().toLowerCase();
        selBox.classList.add("hidden");
        if (q.length < 2) {
          resultsEl.innerHTML = "";
          offBtn.classList.add("hidden");
          return;
        }
        const matches = foodDB.filter((item) => item.name.toLowerCase().includes(q));
        renderResults(matches);
        offBtn.classList.remove("hidden");
        offBtn.textContent = `Искать «${searchEl.value.trim()}» в сети`;
      });

      offBtn.addEventListener("click", async () => {
        const q = searchEl.value.trim();
        if (!q) return;
        offBtn.disabled = true;
        offBtn.textContent = "Поиск в Open Food Facts...";
        try {
          const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=10`;
          const res = await fetch(url);
          const data = await res.json();
          const items = (data.products || [])
            .map((p) => {
              const n = p.nutriments || {};
              const name = (p.product_name_ru || p.product_name || "").trim();
              const cal = Number(n["energy-kcal_100g"]) || 0;
              if (!name || !cal) return null;
              return {
                name: p.brands ? `${name} (${p.brands.split(",")[0]})` : name,
                cal: Math.round(cal),
                p: Number((n.proteins_100g || 0).toFixed(1)),
                f: Number((n.fat_100g || 0).toFixed(1)),
                c: Number((n.carbohydrates_100g || 0).toFixed(1)),
                unit: "g",
                default: 100
              };
            })
            .filter(Boolean);
          renderResults(items);
        } catch {
          resultsEl.innerHTML = `<div class="muted small">Не удалось подключиться к Open Food Facts.</div>`;
        } finally {
          offBtn.disabled = false;
          offBtn.textContent = `Искать «${q}» в сети`;
        }
      });

      qtyEl.addEventListener("input", updateCalc);
      unitEl.addEventListener("change", updateCalc);

      body.querySelector("#food-add-selected").addEventListener("click", () => {
        if (!selectedItem) return;
        const qty = parseFloat(qtyEl.value) || 0;
        if (!qty) return;
        const unit = unitEl.value;
        const grams = unit === "pcs" ? qty * (selectedItem.pieceWeight || 100) : qty;
        const factor = grams / 100;
        const label = unit === "pcs" ? `${qty} шт` : `${Math.round(grams)} г`;
        const d = getDay();
        d.foods.push({
          id: "f" + Date.now(),
          name: `${selectedItem.name} (${label})`,
          cal: Math.round((selectedItem.cal || 0) * factor),
          p: Math.round((selectedItem.p || 0) * factor),
          f: Math.round((selectedItem.f || 0) * factor),
          c: Math.round((selectedItem.c || 0) * factor)
        });
        saveState();
        closeSheet();
        renderAll();
      });

      body.querySelector("#f-save").addEventListener("click", () => {
        const name = body.querySelector("#f-name").value.trim();
        const cal = Number(body.querySelector("#f-cal").value) || 0;
        if (!name || !cal) return;
        const d = getDay();
        d.foods.push({
          id: "f" + Date.now(),
          name,
          cal,
          p: Number(body.querySelector("#f-p").value) || 0,
          f: Number(body.querySelector("#f-f").value) || 0,
          c: Number(body.querySelector("#f-c").value) || 0
        });
        saveState();
        closeSheet();
        renderAll();
      });
    }
  );
});

$("open-add-template-btn").addEventListener("click", () => {
  openSheet(
    "Новый шаблон продукта",
    `
    <input type="text" id="t-name" placeholder="Название (например, Творог 5% 150 г)" />
    <input type="number" id="t-cal" placeholder="Калории (ккал)" />
    <div class="form-row-3">
      <input type="number" id="t-p" placeholder="Б (г)" />
      <input type="number" id="t-f" placeholder="Ж (г)" />
      <input type="number" id="t-c" placeholder="У (г)" />
    </div>
    <button class="btn-primary" id="t-save">Сохранить шаблон</button>
    `,
    (body) => {
      body.querySelector("#t-save").addEventListener("click", () => {
        const name = body.querySelector("#t-name").value.trim();
        const cal = Number(body.querySelector("#t-cal").value) || 0;
        if (!name || !cal) return;
        state.foodTemplates.push({
          id: "t" + Date.now(),
          name,
          cal,
          p: Number(body.querySelector("#t-p").value) || 0,
          f: Number(body.querySelector("#t-f").value) || 0,
          c: Number(body.querySelector("#t-c").value) || 0
        });
        saveState();
        closeSheet();
        renderFood();
      });
    }
  );
});

// 3. ПРИВЫЧКИ И ЦЕЛИ
function renderHabitsAndGoals() {
  const hList = $("all-habits-list");
  if (!state.habits.length) {
    hList.innerHTML = `<div class="card empty-state">Список привычек пуст.</div>`;
  } else {
    hList.innerHTML = state.habits
      .map(
        (h) => `
        <div class="item-row">
          <div class="item-main">
            <div>
              <div class="item-title">${escapeHtml(h.title)}</div>
              <div class="item-sub">${h.type === "counter" ? `Счётчик · цель ${h.target} ${h.unit || ""}` : "Отметка раз в день"}</div>
            </div>
          </div>
          <button class="btn-secondary small-btn" data-del-habit="${h.id}">Удалить</button>
        </div>`
      )
      .join("");

    hList.querySelectorAll("[data-del-habit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.habits = state.habits.filter((x) => x.id !== btn.dataset.delHabit);
        saveState();
        renderAll();
      });
    });
  }

  const gList = $("goals-list");
  if (!state.goals.length) {
    gList.innerHTML = `<div class="card empty-state">Добавь большую цель (например, вес или проект).</div>`;
  } else {
    gList.innerHTML = state.goals
      .map(
        (g) => `
        <div class="item-row">
          <div class="item-main" style="flex-direction:column; align-items:flex-start; gap:6px;">
            <div style="display:flex; justify-content:space-between; width:100%;">
              <span class="item-title">${escapeHtml(g.title)}</span>
              <span class="muted small num">${g.progress || 0}%</span>
            </div>
            <div class="bar-track" style="width:100%;">
              <div class="bar-fill c" style="width:${Math.min(100, g.progress || 0)}%;"></div>
            </div>
          </div>
          <button class="btn-secondary small-btn" data-edit-goal="${g.id}">%</button>
        </div>`
      )
      .join("");

    gList.querySelectorAll("[data-edit-goal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const g = state.goals.find((x) => x.id === btn.dataset.editGoal);
        if (!g) return;
        openSheet(
          g.title,
          `
          <label class="muted small">Прогресс (%)</label>
          <input type="number" min="0" max="100" id="g-prog" value="${g.progress || 0}" />
          <div class="form-row">
            <button class="btn-danger" id="g-del">Удалить</button>
            <button class="btn-primary" id="g-save">Обновить</button>
          </div>
          `,
          (body) => {
            body.querySelector("#g-save").addEventListener("click", () => {
              g.progress = Math.max(0, Math.min(100, Number(body.querySelector("#g-prog").value) || 0));
              saveState();
              closeSheet();
              renderHabitsAndGoals();
            });
            body.querySelector("#g-del").addEventListener("click", () => {
              state.goals = state.goals.filter((x) => x.id !== g.id);
              saveState();
              closeSheet();
              renderHabitsAndGoals();
            });
          }
        );
      });
    });
  }
}

function openAddHabitSheet() {
  openSheet(
    "Новая привычка / навык",
    `
    <input type="text" id="h-title" placeholder="Например: Английский 30 мин" />
    <select id="h-type">
      <option value="check">Простая галочка (сделал / нет)</option>
      <option value="counter">Счётчик (кол-во за день)</option>
    </select>
    <div class="form-row hidden" id="h-counter-fields">
      <input type="number" id="h-target" placeholder="Цель (напр. 20)" value="10" />
      <input type="text" id="h-unit" placeholder="Ед. (мин, стр, раз)" />
    </div>
    <button class="btn-primary" id="h-save">Добавить</button>
    `,
    (body) => {
      const sel = body.querySelector("#h-type");
      const cf = body.querySelector("#h-counter-fields");
      sel.addEventListener("change", () => {
        cf.classList.toggle("hidden", sel.value !== "counter");
      });
      body.querySelector("#h-save").addEventListener("click", () => {
        const title = body.querySelector("#h-title").value.trim();
        if (!title) return;
        const type = sel.value;
        state.habits.push({
          id: "h" + Date.now(),
          title,
          type,
          target: type === "counter" ? Number(body.querySelector("#h-target").value) || 1 : 1,
          unit: type === "counter" ? body.querySelector("#h-unit").value.trim() : ""
        });
        saveState();
        closeSheet();
        renderAll();
      });
    }
  );
}

$("open-add-habit-btn").addEventListener("click", openAddHabitSheet);
$("quick-add-habit-btn").addEventListener("click", openAddHabitSheet);

$("open-add-goal-btn").addEventListener("click", () => {
  openSheet(
    "Новая цель",
    `
    <input type="text" id="g-title" placeholder="Название цели" />
    <input type="number" min="0" max="100" id="g-prog" placeholder="Текущий прогресс (%)" value="0" />
    <button class="btn-primary" id="g-save">Создать</button>
    `,
    (body) => {
      body.querySelector("#g-save").addEventListener("click", () => {
        const title = body.querySelector("#g-title").value.trim();
        if (!title) return;
        state.goals.push({
          id: "g" + Date.now(),
          title,
          progress: Math.max(0, Math.min(100, Number(body.querySelector("#g-prog").value) || 0))
        });
        saveState();
        closeSheet();
        renderHabitsAndGoals();
      });
    }
  );
});

// 4. СПОРТ И ТАЙМЕР
function updateTimerDisplay() {
  const m = String(Math.floor(timerSeconds / 60)).padStart(2, "0");
  const s = String(timerSeconds % 60).padStart(2, "0");
  $("rest-timer-display").textContent = `${m}:${s}`;
}

document.querySelectorAll("[data-sec]").forEach((btn) => {
  btn.addEventListener("click", () => {
    clearInterval(timerInterval);
    timerRunning = false;
    $("timer-toggle-btn").textContent = "Старт";
    timerSeconds = Number(btn.dataset.sec);
    updateTimerDisplay();
  });
});

$("timer-toggle-btn").addEventListener("click", () => {
  if (timerRunning) {
    clearInterval(timerInterval);
    timerRunning = false;
    $("timer-toggle-btn").textContent = "Старт";
  } else {
    timerRunning = true;
    $("timer-toggle-btn").textContent = "Пауза";
    timerInterval = setInterval(() => {
      timerSeconds--;
      if (timerSeconds <= 0) {
        timerSeconds = 0;
        clearInterval(timerInterval);
        timerRunning = false;
        $("timer-toggle-btn").textContent = "Старт";
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      }
      updateTimerDisplay();
    }, 1000);
  }
});

function renderSport() {
  const wList = $("workouts-list");
  if (!state.workouts.length) {
    wList.innerHTML = `<div class="card empty-state">Запиши свою первую тренировку.</div>`;
    return;
  }
  const sorted = [...state.workouts].sort((a, b) => b.date.localeCompare(a.date));
  wList.innerHTML = sorted
    .map(
      (w) => `
      <div class="item-row">
        <div class="item-main">
          <div>
            <div class="item-title">${escapeHtml(w.title)}</div>
            <div class="item-sub">${w.date} · ${escapeHtml(w.notes || "")}</div>
          </div>
        </div>
        <button class="btn-secondary small-btn" data-del-w="${w.id}">✕</button>
      </div>`
    )
    .join("");

  wList.querySelectorAll("[data-del-w]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.workouts = state.workouts.filter((x) => x.id !== btn.dataset.delW);
      saveState();
      renderSport();
    });
  });
}

$("open-add-workout-btn").addEventListener("click", () => {
  openSheet(
    "Записать тренировку",
    `
    <input type="text" id="wo-title" placeholder="Например: Верх тела (гантели + брусья)" />
    <textarea id="wo-notes" rows="4" placeholder="Упражнения, веса, повторения..."></textarea>
    <button class="btn-primary" id="wo-save">Сохранить</button>
    `,
    (body) => {
      body.querySelector("#wo-save").addEventListener("click", () => {
        const title = body.querySelector("#wo-title").value.trim();
        if (!title) return;
        state.workouts.push({
          id: "w" + Date.now(),
          date: todayKey(),
          title,
          notes: body.querySelector("#wo-notes").value.trim()
        });
        saveState();
        closeSheet();
        renderSport();
      });
    }
  );
});

// НАСТРОЙКИ
$("settings-btn").addEventListener("click", () => {
  const s = state.settings;
  openSheet(
    "Настройки",
    `
    <label class="muted small">Цель по калориям (ккал)</label>
    <input type="number" id="s-cal" value="${s.calGoal}" />
    <div class="form-row-3">
      <div><label class="muted small">Б (г)</label><input type="number" id="s-p" value="${s.pGoal}" /></div>
      <div><label class="muted small">Ж (г)</label><input type="number" id="s-f" value="${s.fGoal}" /></div>
      <div><label class="muted small">У (г)</label><input type="number" id="s-c" value="${s.cGoal}" /></div>
    </div>
    <button class="btn-primary" id="s-save">Сохранить цели</button>
    <button class="btn-secondary" id="s-export">Скачать бэкап (JSON)</button>
    <button class="btn-danger" id="s-logout">Выйти из аккаунта</button>
    `,
    (body) => {
      body.querySelector("#s-save").addEventListener("click", () => {
        state.settings = {
          calGoal: Number(body.querySelector("#s-cal").value) || 2200,
          pGoal: Number(body.querySelector("#s-p").value) || 150,
          fGoal: Number(body.querySelector("#s-f").value) || 70,
          cGoal: Number(body.querySelector("#s-c").value) || 220
        };
        saveState();
        closeSheet();
        renderAll();
      });
      body.querySelector("#s-export").addEventListener("click", () => {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `lifeos-backup-${todayKey()}.json`;
        a.click();
        URL.revokeObjectURL(url);
      });
      body.querySelector("#s-logout").addEventListener("click", async () => {
        closeSheet();
        await signOut(auth);
      });
    }
  );
});

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
