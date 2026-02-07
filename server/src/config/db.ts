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
  } catch (err) {
    console.error("❌ MongoDB connection failed", err)
    process.exit(1)
  }
}

export default connectDB
