import { createAdapter } from "@socket.io/redis-adapter"
import { createClient } from "redis"
import type { Server } from "socket.io"

type RedisClients = {
	dataClient: ReturnType<typeof createClient>
	pubClient: ReturnType<typeof createClient>
	subClient: ReturnType<typeof createClient>
}

let redisClients: RedisClients | null = null
let redisInitPromise: Promise<RedisClients | null> | null = null

const getRedisUrl = (): string => (process.env.REDIS_URL || "").trim()

const createRedisClients = async (): Promise<RedisClients | null> => {
	const redisUrl = getRedisUrl()
	if (!redisUrl) {
		return null
	}

	try {
		const isUpstash = redisUrl.includes("upstash.io") || redisUrl.startsWith("rediss://")
		const clientOptions: any = { url: redisUrl }

		if (isUpstash) {
			clientOptions.socket = {
				tls: true,
				reconnectStrategy: (retries: number) => Math.min(retries * 50, 2000),
			}
			clientOptions.pingInterval = 1000 * 60 * 4 // 4 minutes to keep connection alive
			clientOptions.disableOfflineQueue = true
		}

		const dataClient = createClient(clientOptions)
		const pubClient = dataClient.duplicate()
		const subClient = dataClient.duplicate()

		for (const client of [dataClient, pubClient, subClient]) {
			client.on("error", (err) => {
				console.error("❌ Redis client error", err)
			})
		}

		await Promise.all([dataClient.connect(), pubClient.connect(), subClient.connect()])
		redisClients = { dataClient, pubClient, subClient }
		console.log("✅ Redis clients connected")
		return redisClients
	} catch (err) {
		console.error("❌ Redis connection failed", err)
		console.warn("Continuing without Redis; scaling features will fall back to memory")
		return null
	}
}

const ensureRedisClients = async (): Promise<RedisClients | null> => {
	if (redisClients) return redisClients
	if (!redisInitPromise) {
		redisInitPromise = createRedisClients().finally(() => {
			redisInitPromise = null
		})
	}
	return redisInitPromise
}

export const getRedisClient = async () => {
	const clients = await ensureRedisClients()
	return clients?.dataClient ?? null
}

export const configureSocketIoRedisAdapter = async (io: Server): Promise<boolean> => {
	const redisUrl = (process.env.REDIS_URL || "").trim()
	if (!redisUrl) {
		console.warn("REDIS_URL not set — Socket.IO will run without a Redis adapter")
		return false
	}

	try {
		const clients = await ensureRedisClients()
		if (!clients) return false
		io.adapter(createAdapter(clients.pubClient, clients.subClient))
		console.log("✅ Redis adapter connected")
		return true
	} catch (err) {
		console.error("❌ Redis adapter connection failed", err)
		console.warn("Continuing without Redis; real-time traffic will stay single-node")
		return false
	}
}

export const closeRedisConnections = async (): Promise<void> => {
	if (!redisClients) return
	const { dataClient, pubClient, subClient } = redisClients
	redisClients = null
	await Promise.allSettled([dataClient.quit(), pubClient.quit(), subClient.quit()])
}

export const closeRedisAdapter = closeRedisConnections