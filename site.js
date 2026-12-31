"use strict";
const el = id => document.getElementById(id);
const cabinet = "/tutor-cabinet/";
const selector = el("student");
let account, generation = 0, release = () => {};

// Подтверждение в кабинете используется один раз в той же вкладке.
// Разрешение на доступ к материалам независимо проверяется на сервере.
let approval, store;
function pending(){
  return account && store && Object.keys(store).some(k=>k.startsWith("infocode."+account+".") && k.includes(".event."));
}
function warnLeaving(e){
  if(store!==localStorage && pending()){e.preventDefault();e.returnValue=true;}
}
try {
  const raw=sessionStorage.getItem("infocode.confirm");
  sessionStorage.removeItem("infocode.confirm");
  if(new URLSearchParams(location.search).get("confirmed")==="1") approval=JSON.parse(raw);
} catch { approval=null; }
if(location.search) history.replaceState(null,"",location.pathname);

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
  const confirmed=user && approval?.user===user && Date.now()>=approval.at && Date.now()-approval.at<60000;
  const token=approval?.token;
  // На общем компьютере ответы и история существуют только в памяти этой страницы.
  store=approval?.shared ? Object.create({
    getItem(k){return this[k]??null;},
    setItem(k,v){this[k]=v;},
    removeItem(k){delete this[k];}
  }) : localStorage;
  approval=null;
  el("cabinet").textContent="Мой кабинет ↗";
  el("cabinet").href=cabinet;
  if (!confirmed || !token) {
    screen("Информатика", "Тренируйтесь по номерам, решайте пробники и повторяйте задания, в которых ошиблись.",
      user?"Подтвердить аккаунт":"Войти через Tutor Cabinet", cabinet+"infocode-login/?v=access2",
      user?"В Tutor Cabinet проверьте адрес или смените аккаунт.":"Используйте свой аккаунт Tutor Cabinet.");
    return;
  }
  screen("Проверяем доступ", "Подключаем ваш кабинет…");
  try {
    const granted=await rpc("trainer_enter",{token});
    if(ticket!==generation)return;
    if(!granted){
      screen("Подтверждение истекло","Вернитесь в кабинет и подтвердите вход ещё раз.","Подтвердить аккаунт",cabinet+"infocode-login/");
      return;
    }
    const role = await rpc("my_role");
    if (ticket !== generation) return;
    if (role === "tutor") {
      const path=await rpc("trainer_tutor_path");
      if (ticket!==generation) return;
      if (!path) {
        screen("Банк не подключён","Подключите задания в кабинете преподавателя.","Открыть кабинет",cabinet+"trainer/");
        return;
      }
      el("cabinet").textContent="Результаты учеников ↗";
      el("cabinet").href=cabinet+"trainer/";
      await openBank(user,{path,sid:"personal",personal:true});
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

async function openBank(user, {sid,path,personal=false}) {
  const ticket = reset(), key = prefix(user, sid);
  const current = () => generation === ticket;
  const storage=store;
  el("notice").textContent=personal?"История сохраняется только в этом браузере, отдельно от учеников.":"Егор видит все, что ты тут делаешь)";
  if(storage!==localStorage)el("notice").textContent=personal?"Личная практика без сохранения на устройстве":"История в этой вкладке · результаты отправляются Егору";
  screen("Загружаем задания", "Подготавливаем условия и рисунки ФИПИ…");
  try {
    const compressed = await download(path+"/bank.gz");
    const bank = await new Response(compressed.stream().pipeThrough(new DecompressionStream("gzip"))).json();
    if (!current()) return;
    const saved = ["session","journal","dark"];
    const snapshot = Object.fromEntries(saved.map(k=>[k,JSON.parse(storage.getItem(key+k)||"null")]));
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
      if (personal) {
        status("Личная практика");
        try {
          const ownPath=await rpc("trainer_tutor_path");
          if(current() && path!==ownPath) locked();
        } catch { status("Личная практика · нет связи"); }
        return;
      }
      if (busy) { again=true; return; }
      busy=true;
      try {
        const accepted = await flush(user, sid, !document.hidden, focus, storage);
        if (!current()) return;
        if (!accepted) return locked();
        status("Сохранено в кабинете");
      } catch {
        status(storage===localStorage?"Нет связи. Ответы сохранены на устройстве до синхронизации.":"Нет связи. Не закрывайте вкладку до отправки ответов.");
      } finally {
        busy=false;
        if (again) { again=false; void sync(); }
      }
    }
    function record(event) {
      if(personal) return;
      const id = crypto.randomUUID();
      storage.setItem(key+"event."+id, JSON.stringify({...event,id,at:new Date()}));
      void sync();
    }
    port.onmessage = async ({data}) => {
      if (!current()) return;
      try {
        if (saved.includes(data.save)) storage.setItem(key+data.save,JSON.stringify(data.value));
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
        } else if (personal) return;
        else if (data.idle) {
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
      frame.contentWindow.postMessage({tasks:bank.tasks,images:bank.images,snapshot,personal},"*",[channel.port2]);
      status(personal?"Личная практика":"Синхронизация…");
      try { record({kind:"open"}); } catch { status("Не удалось сохранить посещение."); }
      timer=setInterval(sync,45000);
      window.addEventListener("online",sync);
      document.addEventListener("visibilitychange",sync);
    };
    frame.src="./engine/index.html?v=untimed1";
    el("welcome").hidden=true;
    el("workspace").hidden=false;
    document.body.classList.add("training");
    el("frame").append(frame);
  } catch {
    if (current()) failure();
  }
}

window.addEventListener("beforeunload",warnLeaving);
el("logout").onclick = async () => {
  if(pending() && !confirm(store===localStorage?"Есть неотправленные ответы. Они останутся в этом браузере до следующего входа. Выйти?":"Неотправленные ответы будут потеряны. Всё равно выйти?")) return;
  sessionStorage.removeItem("infocode.confirm");
  for (const k of ["portal-view-tab","portal-view-student","portal-student"]) sessionStorage.removeItem(k);
  const {error} = await db.auth.signOut({scope:"local"});
  if (error) el("logout").textContent = "Повторить выход";
};
db.auth.onAuthStateChange((event,session) => {
  const user = session?.user.id || null;
  if (account !== user) setTimeout(()=>{if(account!==user)void enter(user);},0);
});
window.addEventListener("pageshow", e=>{if(e.persisted)location.reload()});
