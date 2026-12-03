export const API_URL: string = (import.meta.env.PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "");

const TOKEN_KEY = "estudios:token";

export type Tipo = "PRACTICA" | "EXAMEN" | "ENTREGA" | "OTRO";
export type Estado = "PENDIENTE" | "HECHO";

export interface Asignatura {
    id: string;
    nombre: string;
    color: string;
    curso: string | null;
}

export interface Evento {
    id: string;
    titulo: string;
    tipo: Tipo;
    asignaturaId: string | null;
    inicio: string;
    fin: string | null;
    todoElDia: boolean;
    estado: Estado;
    notas: string | null;
}

export type EventoInput = Omit<Evento, "id" | "estado">;
export type AsignaturaInput = Omit<Asignatura, "id">;

export class Unauthorized extends Error {}

export class ApiError extends Error {
    constructor(readonly status: number) {
        super(`HTTP ${status}`);
    }
}

export function getToken(): string | null {
    try {
        return localStorage.getItem(TOKEN_KEY);
    } catch {
        return null;
    }
}

function setToken(token: string | null) {
    try {
        if (token) localStorage.setItem(TOKEN_KEY, token);
        else localStorage.removeItem(TOKEN_KEY);
    } catch {
        /* private mode: the session lasts as long as the page */
    }
}

export function logout() {
    setToken(null);
}

/** Throws ApiError with 401 for a wrong password and 429 when locked out. */
export async function login(password: string) {
    const res = await fetch(`${API_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
    });
    if (!res.ok) throw new ApiError(res.status);
    setToken(((await res.json()) as { token: string }).token);
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${getToken() ?? ""}` };
    let res: Response;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    res = await fetch(`${API_URL}/api/estudios${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) {
        setToken(null);
        throw new Unauthorized();
    }
    if (!res.ok) throw new ApiError(res.status);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
    asignaturas: () => call<Asignatura[]>("GET", "/asignaturas"),
    crearAsignatura: (a: AsignaturaInput) => call<Asignatura>("POST", "/asignaturas", a),
    editarAsignatura: (id: string, a: AsignaturaInput) => call<Asignatura>("PUT", `/asignaturas/${id}`, a),
    borrarAsignatura: (id: string) => call<void>("DELETE", `/asignaturas/${id}`),
    eventos: (desde: Date, hasta: Date) =>
        call<Evento[]>("GET", `/eventos?desde=${encodeURIComponent(desde.toISOString())}&hasta=${encodeURIComponent(hasta.toISOString())}`),
    crearEvento: (e: EventoInput) => call<Evento>("POST", "/eventos", e),
    editarEvento: (id: string, e: EventoInput) => call<Evento>("PUT", `/eventos/${id}`, e),
    cambiarEstado: (id: string, estado: Estado) => call<Evento>("PATCH", `/eventos/${id}/estado`, { estado }),
    borrarEvento: (id: string) => call<void>("DELETE", `/eventos/${id}`),
};
