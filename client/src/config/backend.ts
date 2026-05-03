const rawBackendUrl = import.meta.env.VITE_BACKEND_URL?.trim()

if (!rawBackendUrl) {
    throw new Error("Missing VITE_BACKEND_URL. Set it in client/.env and restart/rebuild Vite.")
}

export const BACKEND_URL = rawBackendUrl.replace(/\/+$/, "")

export const apiUrl = (path: string) => `${BACKEND_URL}${path.startsWith("/") ? path : `/${path}`}`
