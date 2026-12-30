const prefix = (user, sid) => "infocode." + user + "." + sid + ".";
// События имеют постоянные UUID. Повторная отправка после обрыва связи безопасна.
async function flush(user, sid, active, focus) {
    const sb = db;
    const base = prefix(user, sid) + "event.";
    do {
        if ((await sb.auth.getSession()).data.session?.user.id !== user)
            return false;
        const keys = Object.keys(localStorage).filter(k => k.startsWith(base)).slice(0, 80);
        const batch = keys.map(k => JSON.parse(localStorage.getItem(k) || "null")).filter(Boolean);
        const { data, error } = await sb.rpc("trainer_record", { student: sid, batch, active, focus_task: focus });
        if (error)
            throw error;
        if (!data)
            return false;
        keys.forEach(k => localStorage.removeItem(k));
        if (keys.length < 80)
            return true;
    } while (true);
}
async function download(path) {
    const { data, error } = await db.storage.from("trainer-private").download(path);
    if (error)
        throw error;
    return data;
}
async function attachment(path, bank, file, label) {
    const [start, length] = bank.files[file];
    const parts = [];
    for (let i = Math.floor(start / bank.chunk); i * bank.chunk < start + length; i++) {
        const block = await download(path + "/" + i + ".bin");
        parts.push(block.slice(Math.max(start - i * bank.chunk, 0), start + length - i * bank.chunk));
    }
    const blob = new Blob(parts);
    if (blob.size !== length)
        throw Error();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = label;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
