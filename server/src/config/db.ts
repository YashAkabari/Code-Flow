import mongoose from "mongoose"

const connectDB = async (): Promise<void> => {
  const MONGO = process.env.MONGODB_URI
  if (!MONGO) {
    console.warn("MONGODB_URI not set — running without DB persistence")
    return
  }
  try {
    await mongoose.connect(MONGO, {
      serverSelectionTimeoutMS: 5000,
      retryWrites: true,
    })

    console.log("✅ MongoDB connected")

    mongoose.connection.on("error", (err) => {
      console.error("❌ MongoDB runtime error", err)
    })

    mongoose.connection.on("disconnected", () => {
      console.warn("⚠️ MongoDB disconnected")
    })

    mongoose.connection.on("reconnected", () => {
      console.log("✅ MongoDB reconnected")
    })
  } catch (err) {
    console.error("❌ MongoDB connection failed", err)
    console.warn("Continuing without DB persistence until MongoDB is reachable")
  }
}

export default connectDB
