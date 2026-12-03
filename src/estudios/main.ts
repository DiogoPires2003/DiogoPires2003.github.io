import { ApiError, Unauthorized, api, getToken, login, logout, type Asignatura, type Evento, type EventoInput, type Tipo } from "./api";
import {
    WEEKDAY_SHORT,
    addDays,
    dayKeyOf,
    dayStart,
    daysCovered,
    longDay,
    madridDate,
    monthGrid,
    monthName,
    splitKey,
    startOfWeek,
    timeOf,
    type DayKey,
} from "./dates";

type Vista = "mes" | "semana" | "lista";

const TIPOS: Record<Tipo, string> = { PRACTICA: "Práctica", EXAMEN: "Examen", ENTREGA: "Entrega", OTRO: "Otro" };
const SIN_COLOR = "#8a8a8a";
const LISTA_DIAS = 14;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function startEstudios(root: HTMLElement) {
    const state = {
        vista: "mes" as Vista,
        cursor: dayKeyOf(new Date()),
        asignaturas: [] as Asignatura[],
        eventos: [] as Evento[],
        cargando: false,
        error: "",
    };
    const dialog = root.querySelector<HTMLDialogElement>("[data-dialog]")!;
    const app = root.querySelector<HTMLElement>("[data-app]")!;

    function today() {
        return dayKeyOf(new Date());
    }

    function visibleDays(): DayKey[] {
        const [y, m] = splitKey(state.cursor);
        const start = state.vista === "semana" ? startOfWeek(state.cursor) : today();
        if (state.vista === "mes") return monthGrid(y, m);
        return Array.from({ length: state.vista === "semana" ? 7 : LISTA_DIAS }, (_, i) => addDays(start, i));
    }

    function asignatura(id: string | null) {
        return state.asignaturas.find((a) => a.id === id) ?? null;
    }

    function porDia(days: DayKey[]) {
        const map = new Map<DayKey, Evento[]>(days.map((d) => [d, []]));
        for (const e of state.eventos) {
            for (const d of daysCovered(new Date(e.inicio), e.fin ? new Date(e.fin) : null)) map.get(d)?.push(e);
        }
        return map;
    }

    async function guard<T>(work: () => Promise<T>): Promise<T | undefined> {
        try {
            state.error = "";
            return await work();
        } catch (e) {
            if (e instanceof Unauthorized) {
                dialog.close();
                renderLogin();
            } else {
                state.error = e instanceof ApiError ? `El servidor respondió con un error (${e.status}).` : "No se pudo conectar con el servidor.";
                render();
            }
            return undefined;
        }
    }

    async function load() {
        const days = visibleDays();
        state.cargando = true;
        render();
        await guard(async () => {
            const [asignaturas, eventos] = await Promise.all([api.asignaturas(), api.eventos(dayStart(days[0]), dayStart(addDays(days[days.length - 1], 1)))]);
            state.asignaturas = asignaturas;
            state.eventos = eventos;
        });
        state.cargando = false;
        if (getToken()) render();
    }

    // --- Login ---------------------------------------------------------------

    function renderLogin(message = "") {
        app.innerHTML = `
            <form data-login class="mx-auto mt-[18vh] max-w-sm px-4">
                <p class="font-mono text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400">Acceso privado</p>
                <h1 class="mt-2 text-4xl font-black tracking-tight">Estudios<span class="text-accent">.</span></h1>
                <label class="mt-8 block font-mono text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400" for="pw">Contraseña</label>
                <input id="pw" name="password" type="password" autocomplete="current-password" required autofocus class="field mt-2" />
                <button class="btn btn-primary mt-4 w-full" type="submit">Entrar</button>
                <p class="mt-4 min-h-6 text-sm text-accent-text" data-login-msg role="alert">${esc(message)}</p>
            </form>`;
        app.querySelector<HTMLInputElement>("#pw")?.focus();
    }

    async function submitLogin(form: HTMLFormElement) {
        const password = (new FormData(form).get("password") as string) ?? "";
        const msg = form.querySelector<HTMLElement>("[data-login-msg]")!;
        const button = form.querySelector<HTMLButtonElement>("button")!;
        button.disabled = true;
        msg.textContent = "Conectando… la primera vez puede tardar hasta un minuto.";
        try {
            await login(password);
            await load();
        } catch (e) {
            msg.textContent =
                e instanceof ApiError && e.status === 401
                    ? "Contraseña incorrecta."
                    : e instanceof ApiError && e.status === 429
                      ? "Demasiados intentos. Vuelve a probar en 15 minutos."
                      : "No se pudo conectar con el servidor.";
            button.disabled = false;
        }
    }

    // --- Calendar ------------------------------------------------------------

    function title() {
        const [y, m] = splitKey(state.cursor);
        const start = startOfWeek(state.cursor);
        const end = addDays(start, 6);
        if (state.vista === "mes") return `${monthName(m)} ${y}`;
        if (state.vista === "lista") return `Próximos ${LISTA_DIAS} días`;
        return `${longDay(start)} – ${longDay(end)}`;
    }

    function chip(e: Evento, conHora: boolean) {
        const a = asignatura(e.asignaturaId);
        const hora = !e.todoElDia && conHora ? `<span class="ev-time">${timeOf(new Date(e.inicio))}</span>` : "";
        return `<button type="button" data-evento="${e.id}" class="ev ${e.estado === "HECHO" ? "ev-done" : ""}" style="--c:${esc(a?.color ?? SIN_COLOR)}" title="${esc(e.titulo)}">
            <span class="ev-tag">${TIPOS[e.tipo]}</span>${hora}<span class="ev-title">${esc(e.titulo)}</span>
        </button>`;
    }

    function renderMes() {
        const days = visibleDays();
        const map = porDia(days);
        const [, month] = splitKey(state.cursor);
        const hoy = today();
        return `
            <div class="grid grid-cols-7 border-l border-t border-neutral-300 dark:border-neutral-700">
                ${WEEKDAY_SHORT.map((d) => `<div class="border-b border-r border-neutral-300 px-2 py-1 font-mono text-xs uppercase tracking-widest text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">${d}</div>`).join("")}
                ${days
                    .map((d) => {
                        const [, m, n] = splitKey(d);
                        return `<div data-dia="${d}" class="day ${m !== month ? "day-out" : ""}">
                            <span class="day-n ${d === hoy ? "day-today" : ""}">${n}</span>
                            <div class="flex flex-col gap-1">${map.get(d)!.map((e) => chip(e, true)).join("")}</div>
                        </div>`;
                    })
                    .join("")}
            </div>`;
    }

    function renderSemana() {
        const days = visibleDays();
        const map = porDia(days);
        const hoy = today();
        return `
            <div class="grid grid-cols-1 border-l border-t border-neutral-300 sm:grid-cols-7 dark:border-neutral-700">
                ${days
                    .map(
                        (d) => `<div data-dia="${d}" class="day day-week">
                            <span class="block font-mono text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400"><span class="day-n ${d === hoy ? "day-today" : ""}">${splitKey(d)[2]}</span> ${longDay(d).split(" ")[0]}</span>
                            <div class="mt-2 flex flex-col gap-1">${map.get(d)!.map((e) => chip(e, true)).join("")}</div>
                        </div>`,
                    )
                    .join("")}
            </div>`;
    }

    function renderLista() {
        const days = visibleDays();
        const map = porDia(days);
        const conEventos = days.filter((d) => map.get(d)!.length);
        if (!conEventos.length) return `<p class="border-t border-neutral-300 py-10 text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">Nada en los próximos ${LISTA_DIAS} días.</p>`;
        return conEventos
            .map(
                (d) => `<section class="border-t border-neutral-300 py-4 dark:border-neutral-700">
                    <h3 class="font-mono text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400">${longDay(d)}${d === today() ? " · hoy" : ""}</h3>
                    <div class="mt-2 flex flex-col gap-1.5">${map.get(d)!.map((e) => chip(e, true)).join("")}</div>
                </section>`,
            )
            .join("");
    }

    function render() {
        const body = state.vista === "mes" ? renderMes() : state.vista === "semana" ? renderSemana() : renderLista();
        const tab = (v: Vista, label: string) => `<button type="button" data-vista="${v}" aria-pressed="${state.vista === v}" class="tab">${label}</button>`;
        app.innerHTML = `
            <header class="flex flex-wrap items-end justify-between gap-4 pb-6">
                <div>
                    <p class="font-mono text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400">Calendario de estudios</p>
                    <h1 class="mt-1 text-3xl font-black tracking-tight first-letter:uppercase sm:text-4xl">${title()}<span class="text-accent">.</span></h1>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <div class="flex" role="group" aria-label="Vista">${tab("mes", "Mes")}${tab("semana", "Semana")}${tab("lista", "14 días")}</div>
                    ${
                        state.vista === "lista"
                            ? ""
                            : `<div class="flex" role="group" aria-label="Navegar">
                                <button type="button" class="tab" data-nav="-1" aria-label="Anterior">←</button>
                                <button type="button" class="tab" data-nav="0">Hoy</button>
                                <button type="button" class="tab" data-nav="1" aria-label="Siguiente">→</button>
                            </div>`
                    }
                </div>
            </header>
            <div class="mb-4 flex flex-wrap items-center gap-2">
                <button type="button" class="btn btn-primary" data-nuevo>+ Nuevo evento</button>
                <button type="button" class="btn" data-asignaturas>Asignaturas</button>
                <span class="ml-auto font-mono text-xs text-neutral-500 dark:text-neutral-400">${state.cargando ? "Cargando…" : ""}</span>
                <button type="button" class="btn" data-theme>Tema</button>
                <button type="button" class="btn" data-logout>Salir</button>
            </div>
            ${state.error ? `<p class="mb-4 text-sm text-accent-text" role="alert">${esc(state.error)}</p>` : ""}
            ${body}
            ${
                state.asignaturas.length
                    ? `<ul class="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm">${state.asignaturas
                          .map((a) => `<li class="flex items-center gap-2"><span class="inline-block size-3" style="background:${esc(a.color)}"></span>${esc(a.nombre)}</li>`)
                          .join("")}</ul>`
                    : ""
            }`;
    }

    function move(step: number) {
        const [y, m] = splitKey(state.cursor);
        if (step === 0) state.cursor = today();
        else if (state.vista === "semana") state.cursor = addDays(state.cursor, 7 * step);
        else state.cursor = `${m + step > 12 ? y + 1 : m + step < 1 ? y - 1 : y}-${String(((m + step + 11) % 12) + 1).padStart(2, "0")}-01`;
        void load();
    }

    // --- Event form ----------------------------------------------------------

    function openEvento(e: Evento | null, dia: DayKey) {
        const inicio = e ? new Date(e.inicio) : null;
        const fecha = inicio ? dayKeyOf(inicio) : dia;
        const todoElDia = e ? e.todoElDia : false;
        const horaInicio = inicio && !e!.todoElDia ? timeOf(inicio) : "09:00";
        const horaFin = e?.fin && !e.todoElDia ? timeOf(new Date(e.fin)) : "";
        const options = state.asignaturas
            .map((a) => `<option value="${a.id}" ${e?.asignaturaId === a.id ? "selected" : ""}>${esc(a.nombre)}</option>`)
            .join("");
        dialog.innerHTML = `
            <form method="dialog" data-form-evento="${e?.id ?? ""}" class="flex flex-col gap-4 p-6">
                <h2 class="text-2xl font-black tracking-tight">${e ? "Editar evento" : "Nuevo evento"}<span class="text-accent">.</span></h2>
                <label class="lbl">Título<input name="titulo" required class="field" value="${esc(e?.titulo ?? "")}" /></label>
                <div class="grid grid-cols-2 gap-3">
                    <label class="lbl">Tipo<select name="tipo" class="field">${(Object.keys(TIPOS) as Tipo[])
                        .map((t) => `<option value="${t}" ${(e?.tipo ?? "PRACTICA") === t ? "selected" : ""}>${TIPOS[t]}</option>`)
                        .join("")}</select></label>
                    <label class="lbl">Asignatura<select name="asignaturaId" class="field"><option value="">Sin asignatura</option>${options}</select></label>
                </div>
                <div class="grid grid-cols-2 gap-3">
                    <label class="lbl">Fecha<input name="fecha" type="date" required class="field" value="${fecha}" /></label>
                    <label class="lbl-check"><input name="todoElDia" type="checkbox" ${todoElDia ? "checked" : ""} /> Todo el día</label>
                </div>
                <div class="grid grid-cols-2 gap-3" data-horas ${todoElDia ? "hidden" : ""}>
                    <label class="lbl">Empieza<input name="horaInicio" type="time" class="field" value="${horaInicio}" ${todoElDia ? "" : "required"} /></label>
                    <label class="lbl">Termina<input name="horaFin" type="time" class="field" value="${horaFin}" /></label>
                </div>
                <label class="lbl">Notas<textarea name="notas" rows="3" class="field">${esc(e?.notas ?? "")}</textarea></label>
                <div class="flex flex-wrap gap-2">
                    <button class="btn btn-primary" type="submit" value="guardar">Guardar</button>
                    ${
                        e
                            ? `<button class="btn" type="button" data-estado="${e.id}">${e.estado === "HECHO" ? "Marcar pendiente" : "Marcar hecho"}</button>
                               <button class="btn btn-danger" type="button" data-borrar-evento="${e.id}">Borrar</button>`
                            : ""
                    }
                    <button class="btn ml-auto" type="button" data-cerrar>Cancelar</button>
                </div>
            </form>`;
        dialog.showModal();
    }

    function readEvento(form: HTMLFormElement): EventoInput {
        const f = new FormData(form);
        const [y, m, d] = splitKey(f.get("fecha") as string);
        const todoElDia = f.get("todoElDia") === "on";
        const [hi, mi] = ((f.get("horaInicio") as string) || "00:00").split(":").map(Number);
        const fin = f.get("horaFin") as string;
        const [hf, mf] = fin ? fin.split(":").map(Number) : [0, 0];
        return {
            titulo: f.get("titulo") as string,
            tipo: f.get("tipo") as Tipo,
            asignaturaId: (f.get("asignaturaId") as string) || null,
            inicio: (todoElDia ? madridDate(y, m, d) : madridDate(y, m, d, hi, mi)).toISOString(),
            fin: !todoElDia && fin ? madridDate(y, m, d, hf, mf).toISOString() : null,
            todoElDia,
            notas: (f.get("notas") as string) || null,
        };
    }

    async function saveEvento(form: HTMLFormElement) {
        const id = form.dataset.formEvento;
        const input = readEvento(form);
        const ok = await guard(() => (id ? api.editarEvento(id, input) : api.crearEvento(input)));
        if (ok) {
            dialog.close();
            void load();
        }
    }

    // --- Asignaturas ---------------------------------------------------------

    function openAsignaturas() {
        const row = (a: Asignatura) => `
            <form data-form-asignatura="${a.id}" class="flex items-center gap-2 border-t border-neutral-300 py-2 dark:border-neutral-700">
                <input name="color" type="color" value="${esc(a.color)}" class="swatch" aria-label="Color" />
                <input name="nombre" required value="${esc(a.nombre)}" class="field flex-1" aria-label="Nombre" />
                <button class="btn" type="submit">Guardar</button>
                <button class="btn btn-danger" type="button" data-borrar-asignatura="${a.id}" aria-label="Borrar ${esc(a.nombre)}">×</button>
            </form>`;
        dialog.innerHTML = `
            <div class="flex flex-col gap-3 p-6">
                <h2 class="text-2xl font-black tracking-tight">Asignaturas<span class="text-accent">.</span></h2>
                <div>${state.asignaturas.map(row).join("") || `<p class="text-sm text-neutral-500 dark:text-neutral-400">Todavía no hay asignaturas.</p>`}</div>
                <form data-form-asignatura="" class="flex items-center gap-2 border-t border-neutral-300 pt-3 dark:border-neutral-700">
                    <input name="color" type="color" value="#e63946" class="swatch" aria-label="Color" />
                    <input name="nombre" required placeholder="Nueva asignatura" class="field flex-1" aria-label="Nombre" />
                    <button class="btn btn-primary" type="submit">Añadir</button>
                </form>
                <button class="btn self-end" type="button" data-cerrar>Cerrar</button>
            </div>`;
        if (!dialog.open) dialog.showModal();
    }

    async function saveAsignatura(form: HTMLFormElement) {
        const id = form.dataset.formAsignatura;
        const f = new FormData(form);
        const prev = id ? asignatura(id) : null;
        const input = { nombre: f.get("nombre") as string, color: f.get("color") as string, curso: prev?.curso ?? null };
        const ok = await guard(() => (id ? api.editarAsignatura(id, input) : api.crearAsignatura(input)));
        if (ok) {
            state.asignaturas = await guard(api.asignaturas) ?? state.asignaturas;
            openAsignaturas();
            render();
        }
    }

    // --- Events --------------------------------------------------------------

    root.addEventListener("submit", (ev) => {
        const form = ev.target as HTMLFormElement;
        ev.preventDefault();
        if (form.matches("[data-login]")) void submitLogin(form);
        else if (form.dataset.formEvento !== undefined) void saveEvento(form);
        else if (form.dataset.formAsignatura !== undefined) void saveAsignatura(form);
    });

    root.addEventListener("change", (ev) => {
        const input = ev.target as HTMLInputElement;
        const horas = dialog.querySelector<HTMLElement>("[data-horas]");
        if (input.name !== "todoElDia" || !horas) return;
        horas.hidden = input.checked;
        horas.querySelector<HTMLInputElement>("[name=horaInicio]")!.required = !input.checked;
    });

    root.addEventListener("click", async (ev) => {
        const target = ev.target as HTMLElement;
        const el = target.closest<HTMLElement>("button, [data-dia]");
        let d: DOMStringMap;
        let e: Evento | undefined;
        if (target === dialog) return dialog.close();
        if (!el) return;
        d = el.dataset;
        if (d.vista) {
            state.vista = d.vista as Vista;
            void load();
        } else if (d.nav !== undefined) move(Number(d.nav));
        else if (d.nuevo !== undefined) openEvento(null, state.vista === "lista" ? today() : state.cursor);
        else if (d.evento) {
            e = state.eventos.find((x) => x.id === d.evento);
            if (e) openEvento(e, dayKeyOf(new Date(e.inicio)));
        } else if (d.dia) openEvento(null, d.dia);
        else if (d.asignaturas !== undefined) openAsignaturas();
        else if (d.cerrar !== undefined) dialog.close();
        else if (d.estado) {
            e = state.eventos.find((x) => x.id === d.estado);
            if (e && (await guard(() => api.cambiarEstado(e!.id, e!.estado === "HECHO" ? "PENDIENTE" : "HECHO")))) {
                dialog.close();
                void load();
            }
        } else if (d.borrarEvento) {
            if (!confirm("¿Borrar este evento?")) return;
            await guard(() => api.borrarEvento(d.borrarEvento!));
            if (!state.error && getToken()) {
                dialog.close();
                void load();
            }
        } else if (d.borrarAsignatura) {
            if (!confirm("¿Borrar la asignatura? Sus eventos se quedan sin asignatura.")) return;
            await guard(() => api.borrarAsignatura(d.borrarAsignatura!));
            await load();
            openAsignaturas();
        } else if (d.theme !== undefined) toggleTheme();
        else if (d.logout !== undefined) {
            logout();
            renderLogin();
        }
    });

    if (getToken()) void load();
    else renderLogin();
}

function toggleTheme() {
    const dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    try {
        localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
        /* fine */
    }
}
