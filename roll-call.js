"use strict";

const byId = (id) => document.getElementById(id);
const colors = { red: "#bd242a", blue: "#2459bd", purple: "#743bb1", black: "#161a23" };
const swatches = [...document.querySelectorAll("[data-color]")];
const countInput = byId("count");
const countMinus = byId("count-minus");
const countPlus = byId("count-plus");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const motion = () => reducedMotion.matches ? undefined : window.gsap;

function normalize(names) {
  return Array.isArray(names)
    ? [...new Set(names.filter(name => typeof name === "string").map(name => name.trim()).filter(Boolean))]
    : [];
}

function readNames(key) {
  try {
    return normalize(JSON.parse(localStorage.getItem(key)));
  } catch {
    return [];
  }
}

let students = readNames("savedStudents");
let called = new Set(readNames("alreadyCalled").filter(name => students.includes(name)));
let busy = false;
let passwordAction;
let expectedPassword;
let selectedColor = "black";
try {
  const stored = localStorage.getItem("selectedStudentColor");
  if (Object.hasOwn(colors, stored)) selectedColor = stored;
} catch {
  // Drawing remains available when storage is disabled.
}

function status(text) {
  byId("status").textContent = text;
}

function save(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    status("当前浏览环境无法保存数据。");
    return false;
  }
}

function saveProgress() {
  save("alreadyCalled", JSON.stringify([...called]));
}

function applyColor(color) {
  document.documentElement.style.setProperty("--name", colors[color]);
  for (const swatch of swatches) {
    swatch.setAttribute("aria-pressed", String(swatch.dataset.color === color));
  }
}

function updateCountButtons() {
  const count = countInput.valueAsNumber;
  countMinus.disabled = busy || !(count > 1);
  countPlus.disabled = busy || count >= (students.length || Number.MAX_SAFE_INTEGER);
}

function lock(value) {
  busy = value;
  for (const id of ["draw", "count", "upload", "reset"]) byId(id).disabled = value;
  updateCountButtons();
}

countInput.addEventListener("input", updateCountButtons);
countMinus.addEventListener("click", () => {
  countInput.stepDown();
  updateCountButtons();
});
countPlus.addEventListener("click", () => {
  countInput.stepUp();
  updateCountButtons();
});

function sample(remaining, count) {
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (remaining.length - i));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  return remaining.slice(0, count);
}

function drawBatch(count) {
  const remaining = students.filter(name => !called.has(name));
  if (count <= remaining.length) {
    const names = sample(remaining, count);
    return { names, nextCalled: new Set([...called, ...names]) };
  }

  const tail = sample(remaining, remaining.length);
  const previousRoundPicks = new Set(tail);
  // Skip same-batch duplicates without marking them as called in the new round.
  const newRoundPool = students.filter(name => !previousRoundPicks.has(name));
  const head = sample(newRoundPool, count - tail.length);
  return { names: [...tail, ...head], nextCalled: new Set(head) };
}

function reveal(names) {
  const results = byId("results");
  byId("preview").hidden = true;
  results.className = names.length === 1 ? "single" : "group";
  const entries = names.map(name => {
    const entry = document.createElement("span");
    entry.textContent = name;
    return entry;
  });
  results.replaceChildren(...entries);
  results.scrollTop = 0;
  motion()?.from(entries, {
    opacity: 0, y: 12, duration: .26, ease: "power2.out",
    stagger: { amount: .18 }, clearProps: "opacity,transform"
  });
}

function roll(onComplete) {
  const gsap = motion();
  if (!gsap) {
    onComplete();
    return;
  }
  const preview = byId("preview");
  const nextName = () => {
    preview.textContent = students[Math.floor(Math.random() * students.length)];
  };
  const timeline = gsap.timeline({ onComplete });
  byId("results").replaceChildren();
  nextName();
  preview.hidden = false;
  timeline.fromTo(preview, { opacity: .35, y: 5 }, {
    opacity: 1, y: 0, duration: .105, repeat: 5, repeatRefresh: true,
    onRepeat: nextName, clearProps: "opacity,transform"
  });
}

byId("draw-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy) return;
  if (!students.length) {
    status("请先上传名单。");
    return;
  }
  const count = countInput.valueAsNumber;
  if (!Number.isSafeInteger(count) || count < 1 || count > students.length) {
    status(count > students.length ? "抽取人数不能超过名单总人数。" : "请输入正整数。");
    return;
  }

  const { names, nextCalled } = drawBatch(count);
  lock(true);
  status("正在点名…");
  roll(() => {
    called = nextCalled;
    reveal(names);
    status(count === 1 ? "被点名的同学" : `本次抽中 ${count} 人`);
    saveProgress();
    lock(false);
  });
});

function openPassword(action, title) {
  if (busy) return;
  const now = new Date();
  expectedPassword = [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, "0")).join("");
  passwordAction = action;
  byId("password-title").textContent = title;
  byId("password-error").textContent = "";
  byId("password").value = "";
  const dialog = byId("password-dialog");
  dialog.showModal();
  motion()?.fromTo(dialog, { opacity: 0, y: 6 }, {
    opacity: 1, y: 0, duration: .18, clearProps: "opacity,transform", overwrite: true
  });
}

byId("password-cancel").addEventListener("click", () => byId("password-dialog").close());

byId("password-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (byId("password").value !== expectedPassword) {
    byId("password-error").textContent = "密码错误，请重新输入。";
    byId("password").select();
    return;
  }
  byId("password-dialog").close();
  passwordAction();
});

byId("upload").addEventListener("click", () => {
  openPassword(() => {
    byId("roster").value = "";
    byId("roster").click();
  }, "上传名单");
});

byId("roster").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  lock(true);
  try {
    const names = normalize((await file.text()).split(/\r\n?|\n/));
    if (!names.length) {
      status("名单为空，请上传每行一个名字的文本文件。");
      return;
    }
    if (!save("savedStudents", JSON.stringify(names))) return;
    students = names;
    called = new Set([...called].filter(name => names.includes(name)));
    byId("results").replaceChildren();
    status("名单已更新");
    saveProgress();
  } catch {
    status("无法读取名单，请重新选择文本文件。");
  } finally {
    lock(false);
  }
});

byId("reset").addEventListener("click", () => {
  openPassword(() => {
    called.clear();
    byId("results").replaceChildren();
    status("本轮记录已重置");
    saveProgress();
  }, "重置本轮");
});

for (const swatch of swatches) {
  const color = swatch.dataset.color;
  swatch.style.setProperty("--swatch", colors[color]);
  swatch.addEventListener("click", () => {
    applyColor(color);
    save("selectedStudentColor", color);
  });
}

applyColor(selectedColor);
updateCountButtons();
status(students.length ? "被点名的同学" : "上传名单后即可点名");
