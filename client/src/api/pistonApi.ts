import axios, { AxiosInstance } from "axios"
import { apiUrl } from "@/config/backend"

const instance: AxiosInstance = axios.create({
    baseURL: apiUrl("/api"),
    headers: {
        "Content-Type": "application/json",
    },
})

export default instance
