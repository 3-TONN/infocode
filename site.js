"use strict";
const el = id => document.getElementById(id);
const cabinet = "/tutor-cabinet/";
const selector = el("student");
let account, generation = 0, release = () => {};

function reset() {
  document.body.classList.remove("training");
  generation++;
  release();
  release = () => {};
  el("frame").replaceChildren();
  el("workspace").hidden = true;
  el("welcome").hidden = false;
  return generation;
}
function screen(title, subtitle, label, url, hint = "") {
  el("title").textContent = title;
  el("subtitle").textContent = subtitle;
  el("action").textContent = label;
  el("action").hidden = !label;
  el("action").href = url || "./";
  el("hint").textContent = hint;
}
function locked() {
  reset();
  screen("Доступ закрыт", "Попросите преподавателя подключить ваш аккаунт ученика к ИнфоКоду.", "Открыть кабинет", cabinet);
}
function failure() {
  reset();
  screen("Не удалось открыть задания", "Проверьте интернет и повторите загрузку.", "Повторить", "./");
}
async function rpc(name, args) {
  const {data, error} = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

// Разрешение проверяется на сервере. Ссылка не содержит токенов или адреса ученика.
async function enter(user) {
  account = user;
  const ticket = reset();
  selector.hidden = true;
  selector.replaceChildren();
  el("logout").hidden = !user;
  if (!user) {
    screen("Информатика", "Тренируйтесь по номерам, решайте пробники и повторяйте задания, в которых ошиблись.",
      "Войти через Tutor Cabinet", cabinet+"infocode-login/?from=infocode", "Используйте аккаунт, который подключил преподаватель.");
    return;
  }
  screen("Проверяем доступ", "Подключаем ваш кабинет…");
  try {
    const role = await rpc("my_role");
    if (ticket !== generation) return;
    if (role === "tutor") {
      screen("Кабинет преподавателя", "Проверяйте ответы, следите за тренировками и открывайте доступ ученикам в Tutor Cabinet.",
        "Перейти к результатам", cabinet+"trainer/", "Отправьте ученикам ссылку 3-tonn.github.io/infocode/");
      return;
    }
    if (role !== "student") return locked();
    const ids = await rpc("my_student_ids");
    const allowed = (await Promise.all(ids.map(async sid => ({
      sid, path: await rpc("trainer_path", {student:sid})
    })))).filter(x=>x.path);
    if (ticket !== generation) return;
    if (!allowed.length) return locked();
    if (allowed.length > 1) {
      const profiles = await rpc("portal_students");
      if (ticket !== generation) return;
      allowed.forEach(({sid}, i) => selector.add(new Option(profiles.find(s=>s.id===sid)?.full_name || "Ученик "+(i+1), sid)));
      selector.hidden = false;
      selector.onchange = () => openBank(user, allowed[selector.selectedIndex]);
    }
    await openBank(user, allowed[0]);
  } catch {
    if (ticket === generation) failure();
  }
}

async function openBank(user, {sid,path}) {
  const ticket = reset(), key = prefix(user, sid);
  const current = () => generation === ticket;
  screen("Загружаем задания", "Подготавливаем условия и рисунки ФИПИ…");
  try {
    const compressed = await download(path+"/bank.gz");
    const bank = await new Response(compressed.stream().pipeThrough(new DecompressionStream("gzip"))).json();
    if (!current()) return;
    const saved = ["session","journal","dark"];
    const snapshot = Object.fromEntries(saved.map(k=>[k,JSON.parse(localStorage.getItem(key+k)||"null")]));
    const channel = new MessageChannel(), port = channel.port1;
    const frame = document.createElement("iframe");
    frame.title = "ИнфоКод";
    frame.setAttribute("sandbox", "allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox");
    let focus = null, busy = false, again = false, timer, fileBusy = false;
    function status(message) {
      if (current() && !fileBusy) el("state").textContent = message;
    }
    async function sync() {
      if (!current()) return;
      if (busy) { again=true; return; }
      busy=true;
      try {
        const accepted = await flush(user, sid, !document.hidden, focus);
        if (!current()) return;
        if (!accepted) return locked();
        status("Сохранено в кабинете");
      } catch {
        status("Нет связи. Ответы сохранены на устройстве до синхронизации.");
      } finally {
        busy=false;
        if (again) { again=false; void sync(); }
      }
    }
    function record(event) {
      const id = crypto.randomUUID();
      localStorage.setItem(key+"event."+id, JSON.stringify({...event,id,at:new Date()}));
      void sync();
    }
    port.onmessage = async ({data}) => {
      if (!current()) return;
      try {
        if (saved.includes(data.save)) localStorage.setItem(key+data.save,JSON.stringify(data.value));
        else if (data.file && Object.hasOwn(bank.files,data.file)) {
          status("Скачиваем файл…");
          fileBusy=true;
          try {
            await attachment(path,bank,data.file,data.label);
            fileBusy=false;
            void sync();
          } catch {
            fileBusy=false;
            status("Не удалось скачать файл. Проверьте подключение.");
          }
        } else if (data.idle) {
          focus=null;
          void sync();
        } else if (["view","answer","start","finish"].includes(data.kind)) {
          focus=data.kind==="finish"?null:data.task;
          record(data);
        }
      } catch {
        status("Не удалось сохранить ответ. Проверьте свободное место в браузере.");
      }
    };
    release = () => {
      clearInterval(timer);
      port.close();
      window.removeEventListener("online",sync);
      document.removeEventListener("visibilitychange",sync);
    };
    // Изолированный тренажёр получает только банк и историю этой карточки.
    frame.onload = () => {
      if (!current()) return;
      frame.onload=null;
      frame.contentWindow.postMessage({tasks:bank.tasks,images:bank.images,snapshot},"*",[channel.port2]);
      status("Синхронизация…");
      try { record({kind:"open"}); } catch { status("Не удалось сохранить посещение."); }
      timer=setInterval(sync,45000);
      window.addEventListener("online",sync);
      document.addEventListener("visibilitychange",sync);
    };
    frame.src="./engine/index.html";
    el("welcome").hidden=true;
    el("workspace").hidden=false;
    document.body.classList.add("training");
    el("frame").append(frame);
  } catch {
    if (current()) failure();
  }
}

el("logout").onclick = async () => {
  const {error} = await db.auth.signOut({scope:"local"});
  if (error) el("logout").textContent = "Повторить выход";
};
db.auth.onAuthStateChange((event,session) => {
  const user = session?.user.id || null;
  if (account !== user) setTimeout(()=>{if(account!==user)void enter(user);},0);
});
window.addEventListener("pageshow", e=>{if(e.persisted)location.reload()});
