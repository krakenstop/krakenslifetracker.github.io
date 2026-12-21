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

const formatDateKey = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const parseDateKey = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const todayKey = () => formatDateKey(new Date());

const shiftDateKey = (key, deltaDays) => {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + deltaDays);
  return formatDateKey(d);
};

// Текущая выбранная дата для просмотра/редактирования
let selectedDate = todayKey();

const formatReadableDate = (key) => {
  const tk = todayKey();
  const yk = shiftDateKey(tk, -1);
  if (key === tk) return "Сегодня";
  if (key === yk) return "Вчера";
  const d = parseDateKey(key);
  return d.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "long" });
};

const formatShortDate = (key) => {
  const d = parseDateKey(key);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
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

function updateHeaderDate() {
  const opts = { weekday: "short", day: "numeric", month: "long" };
  $("header-date").textContent = parseDateKey(selectedDate).toLocaleDateString("ru-RU", opts);
}
updateHeaderDate();

// Переключатель дат
function setSelectedDate(newKey) {
  if (!newKey) return;
  const tk = todayKey();
  selectedDate = newKey > tk ? tk : newKey;
  updateHeaderDate();
  renderAll();
}

$("date-prev-btn").addEventListener("click", () => {
  setSelectedDate(shiftDateKey(selectedDate, -1));
});

$("date-next-btn").addEventListener("click", () => {
  if (selectedDate < todayKey()) {
    setSelectedDate(shiftDateKey(selectedDate, 1));
  }
});

$("date-today-btn").addEventListener("click", () => {
  setSelectedDate(todayKey());
});

$("date-picker-input").addEventListener("change", (e) => {
  if (e.target.value) setSelectedDate(e.target.value);
});

// Мгновенный показ приложения, если уже были залогинены
if (localStorage.getItem(AUTH_FLAG_KEY) === "1") {
  authScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
  renderAll();
  setTimeout(hideSplash, 380);
}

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

function getDay(key = selectedDate) {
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
    $("page-title").textContent = tab === "today" ? formatReadableDate(selectedDate) : (tabTitles[tab] || "LifeOS");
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

// 1. СЕГОДНЯ (или выбранная дата)
function renderToday() {
  const tk = todayKey();
  const isToday = selectedDate === tk;
  const activeTab = document.querySelector(".tab-btn.active")?.dataset.tab;
  if (activeTab === "today") {
    $("page-title").textContent = formatReadableDate(selectedDate);
  }

  $("active-date-label").textContent = isToday
    ? `Сегодня · ${formatShortDate(selectedDate)}`
    : formatReadableDate(selectedDate);
  $("date-picker-input").value = selectedDate;
  $("date-picker-input").max = tk;
  $("date-next-btn").disabled = isToday;
  $("date-today-btn").classList.toggle("hidden", isToday);

  const day = getDay(selectedDate);
  const totals = calcFoodTotals(day);
  const goal = state.settings.calGoal || 2200;

  $("today-cal-val").textContent = Math.round(totals.cal);
  $("today-cal-goal").textContent = `из ${goal} ккал`;

  const circumference = 213.6;
  const pct = Math.min(1, totals.cal / goal);
  $("today-cal-ring").style.strokeDashoffset = circumference * (1 - pct);

  // Вес: показываем за выбранную дату, если есть, иначе последний до этой даты
  const sortedW = [...state.weights]
    .filter((w) => w.date <= selectedDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sortedW.length > 0) {
    const last = sortedW[sortedW.length - 1];
    $("today-weight-val").textContent = last.val;
    if (last.date === selectedDate) {
      if (sortedW.length > 1) {
        const prev = sortedW[sortedW.length - 2];
        const diff = (last.val - prev.val).toFixed(1);
        $("today-weight-diff").textContent = `${diff > 0 ? "+" : ""}${diff} кг к прошлому`;
      } else {
        $("today-weight-diff").textContent = "Записано за этот день";
      }
    } else {
      $("today-weight-diff").textContent = `Замер от ${formatShortDate(last.date)}`;
    }
  } else {
    $("today-weight-val").textContent = "—";
    $("today-weight-diff").textContent = "Нажми, чтобы записать";
  }

  // Привычки за выбранную дату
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
        const d = getDay(selectedDate);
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
        const d = getDay(selectedDate);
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
  const d = getDay(selectedDate);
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
    const d = getDay(selectedDate);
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
  const existing = state.weights.find((x) => x.date === selectedDate);
  const sortedW = [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
  const lastVal = existing ? existing.val : (sortedW.length ? sortedW[sortedW.length - 1].val : "");
  openSheet(
    `Вес · ${formatReadableDate(selectedDate)}`,
    `
    <input type="number" step="0.1" id="w-input" placeholder="Например: 89.2" value="${lastVal}" />
    <button class="btn-primary" id="w-save">Сохранить</button>
    `,
    (body) => {
      body.querySelector("#w-save").addEventListener("click", () => {
        const val = parseFloat(body.querySelector("#w-input").value);
        if (!val) return;
        const ex = state.weights.find((x) => x.date === selectedDate);
        if (ex) ex.val = val;
        else state.weights.push({ date: selectedDate, val });
        saveState();
        closeSheet();
        renderToday();
      });
    }
  );
});

// 2. ПИТАНИЕ (за выбранную дату)
function renderFood() {
  const day = getDay(selectedDate);
  const totals = calcFoodTotals(day);
  const s = state.settings;

  $("food-date-label").textContent =
    selectedDate === todayKey()
      ? "Съедено сегодня"
      : `Съедено · ${formatReadableDate(selectedDate)}`;
  $("food-cal-total").textContent = Math.round(totals.cal);
  $("food-cal-goal-label").textContent = `/ ${s.calGoal} ккал`;

  $("food-p-val").textContent = `${Math.round(totals.p)} г`;
  $("food-f-val").textContent = `${Math.round(totals.f)} г`;
  $("food-c-val").textContent = `${Math.round(totals.c)} г`;

  $("food-p-bar").style.width = `${Math.min(100, (totals.p / (s.pGoal || 150)) * 100)}%`;
  $("food-f-bar").style.width = `${Math.min(100, (totals.f / (s.fGoal || 70)) * 100)}%`;
  $("food-c-bar").style.width = `${Math.min(100, (totals.c / (s.cGoal || 220)) * 100)}%`;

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
      const d = getDay(selectedDate);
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

  const logEl = $("food-log-list");
  if (!day.foods.length) {
    logEl.innerHTML = `<div class="card empty-state">За этот день пока ничего не записано.</div>`;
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
        const d = getDay(selectedDate);
        d.foods = d.foods.filter((x) => x.id !== btn.dataset.delFood);
        saveState();
        renderAll();
      });
    });
  }
}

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
        const d = getDay(selectedDate);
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
        const d = getDay(selectedDate);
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
          date: selectedDate,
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

// 5. ПРОГРЕСС И СТАТИСТИКА
function buildWeightChartSvg(weights) {
  if (!weights.length) {
    return `<div class="muted small">Пока нет замеров веса. Нажми на карточку «Вес» на вкладке «Сегодня».</div>`;
  }
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date)).slice(-15);
  if (sorted.length === 1) {
    return `<div class="muted small">Замер от ${formatShortDate(sorted[0].date)}: <strong>${sorted[0].val} кг</strong>. Добавь ещё хотя бы один, чтобы построить график.</div>`;
  }
  const w = 300;
  const h = 110;
  const padX = 14;
  const padY = 18;
  const vals = sorted.map((x) => Number(x.val));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;

  const pts = sorted.map((item, i) => {
    const x = padX + (i / (sorted.length - 1)) * (w - padX * 2);
    const y = h - padY - ((Number(item.val) - min) / span) * (h - padY * 2);
    return { x, y, val: item.val, date: item.date };
  });

  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const circles = pts
    .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="var(--accent)" />`)
    .join("");

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block;">
      <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      ${circles}
      <text x="${padX}" y="12" fill="var(--text-muted)" font-size="10">${max} кг</text>
      <text x="${padX}" y="${h - 4}" fill="var(--text-muted)" font-size="10">${min} кг</text>
      <text x="${w - padX}" y="${h - 4}" fill="var(--text-muted)" font-size="10" text-anchor="end">${formatShortDate(sorted[sorted.length - 1].date)}</text>
    </svg>
  `;
}

function calcHabitStreak(habit) {
  let streak = 0;
  let cursor = todayKey();
  const target = habit.type === "check" ? 1 : habit.target || 1;
  for (let i = 0; i < 365; i++) {
    const day = state.days[cursor];
    const val = day && day.habits ? Number(day.habits[habit.id]) || 0 : 0;
    if (val >= target) {
      streak++;
    } else if (i === 0) {
      // Сегодня ещё не закончено — продолжаем считать со вчера
    } else {
      break;
    }
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

$("stats-btn").addEventListener("click", () => {
  const tk = todayKey();
  const last7 = Array.from({ length: 7 }, (_, i) => shiftDateKey(tk, -i));
  const last14 = Array.from({ length: 14 }, (_, i) => shiftDateKey(tk, -(13 - i)));

  // Средние за 7 дней
  let calSum = 0;
  let calDays = 0;
  let enSum = 0;
  let enDays = 0;
  last7.forEach((k) => {
    const d = state.days[k];
    if (!d) return;
    const t = calcFoodTotals(d);
    if (t.cal > 0) {
      calSum += t.cal;
      calDays++;
    }
    if (Number(d.energy) > 0) {
      enSum += Number(d.energy);
      enDays++;
    }
  });
  const avgCal = calDays ? `${Math.round(calSum / calDays)} ккал` : "—";
  const avgEn = enDays ? `${(enSum / enDays).toFixed(1)} / 5` : "—";

  // Вес: разница
  const sortedW = [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
  let weightDiffText = "";
  if (sortedW.length >= 2) {
    const diff = (sortedW[sortedW.length - 1].val - sortedW[0].val).toFixed(1);
    weightDiffText = `${diff > 0 ? "+" : ""}${diff} кг`;
  }

  // Сетка привычек за 14 дней
  const habitsHtml = state.habits.length
    ? state.habits
        .map((h) => {
          const target = h.type === "check" ? 1 : h.target || 1;
          const streak = calcHabitStreak(h);
          const dots = last14
            .map((k) => {
              const d = state.days[k];
              const done = d && d.habits && (Number(d.habits[h.id]) || 0) >= target;
              return `<div class="heatmap-dot ${done ? "done" : ""}" title="${k}"></div>`;
            })
            .join("");
          return `
            <div class="habit-heatmap-row">
              <div class="habit-heatmap-head">
                <span>${escapeHtml(h.title)}</span>
                <span class="habit-streak">${streak > 0 ? `🔥 ${streak} дн.` : "—"}</span>
              </div>
              <div class="heatmap-dots">${dots}</div>
            </div>`;
        })
        .join("")
    : `<div class="muted small">Пока нет привычек.</div>`;

  // История заметок
  const notes = Object.entries(state.days)
    .filter(([, d]) => (d.note && d.note.trim()) || Number(d.energy) > 0)
    .sort(([a], [b]) => b.localeCompare(a));

  const notesHtml = notes.length
    ? notes
        .map(
          ([k, d]) => `
          <div class="note-history-item" data-jump-date="${k}">
            <div class="note-history-head">
              <span>${formatReadableDate(k)} · ${formatShortDate(k)}</span>
              ${Number(d.energy) > 0 ? `<span class="energy-badge">⚡ ${d.energy}/5</span>` : ""}
            </div>
            ${d.note && d.note.trim() ? `<div class="note-history-text">${escapeHtml(d.note)}</div>` : `<div class="muted small">Без текста заметки</div>`}
          </div>`
        )
        .join("")
    : `<div class="muted small">Сохранённых заметок пока нет.</div>`;

  openSheet(
    "Прогресс и история",
    `
    <div class="stats-kpi-grid">
      <div class="stats-kpi">
        <div class="muted small">Средний калораж (7 дн)</div>
        <div class="kpi-val">${avgCal}</div>
      </div>
      <div class="stats-kpi">
        <div class="muted small">Средняя энергия (7 дн)</div>
        <div class="kpi-val">${avgEn}</div>
      </div>
    </div>

    <div class="stats-section">
      <div class="stats-title">
        <span>Динамика веса</span>
        <span class="muted small">${weightDiffText}</span>
      </div>
      ${buildWeightChartSvg(state.weights)}
    </div>

    <div class="stats-section">
      <div class="stats-title">
        <span>Привычки · 14 дней</span>
      </div>
      ${habitsHtml}
    </div>

    <div class="stats-section">
      <div class="stats-title">
        <span>История заметок</span>
        <span class="muted small">нажми, чтобы открыть день</span>
      </div>
      <div class="list-stack">${notesHtml}</div>
    </div>
    `,
    (body) => {
      body.querySelectorAll("[data-jump-date]").forEach((el) => {
        el.addEventListener("click", () => {
          const targetDate = el.dataset.jumpDate;
          closeSheet();
          document.querySelector('.tab-btn[data-tab="today"]').click();
          setSelectedDate(targetDate);
        });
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
