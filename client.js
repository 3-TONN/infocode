// Публичные настройки Supabase. Доступ проверяют политики проекта.
const db = window.supabase.createClient("https://uodewqpogryikltnryzm.supabase.co", "sb_publishable_AgKq4DxGUZqJTJ8Ix8Dg3A_iS6En0va", {auth:{detectSessionInUrl:false,...(sessionStorage.getItem("cabinet.shared")?{storage:sessionStorage,storageKey:"tutor-tab-session"}:{})}});
