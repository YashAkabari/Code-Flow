export function formatDate(timestamp: string) {
    const date = new Date(timestamp)

    // Get hours and minutes
    let hours = date.getHours()
    const minutes = String(date.getMinutes()).padStart(2, "0")

    // Determine AM or PM
    const amOrPm = hours >= 12 ? "PM" : "AM"

    // Convert to 12-hour format
    hours = hours % 12
    hours = hours ? hours : 12 // Handle midnight

    // Format the date string
    const formattedTime = `${hours}:${minutes} ${amOrPm}`

    return formattedTime
}

export function formatDateShort(timestamp: string) {
    const date = new Date(timestamp)
    if (isNaN(date.getTime())) return timestamp

    const yyyy = date.getFullYear()
    const mm = String(date.getMonth() + 1).padStart(2, "0")
    const dd = String(date.getDate()).padStart(2, "0")
    const hh = String(date.getHours()).padStart(2, "0")
    const min = String(date.getMinutes()).padStart(2, "0")

    return `${yyyy}-${mm}-${dd} ${hh}:${min}`
}

export function formatWhatsApp(timestamp: string) {
    const date = new Date(timestamp)
    if (isNaN(date.getTime())) return timestamp

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000)

    const pad2 = (n: number) => String(n).padStart(2, "0")

    const hours24 = date.getHours()
    const minutes = pad2(date.getMinutes())
    const ampm = hours24 >= 12 ? "PM" : "AM"
    let hours12 = hours24 % 12
    hours12 = hours12 === 0 ? 12 : hours12
    const timeStr = `${hours12}:${minutes} ${ampm}`

    if (date >= startOfToday) {
        // today -> show 'Today' + time
        return `Today ${timeStr}`
    }

    if (date >= startOfYesterday && date < startOfToday) {
        // yesterday
        return `Yesterday ${timeStr}`
    }

    // older dates -> show 'DD Mon' and time, e.g., '15 Dec 8:30 PM'
    const day = pad2(date.getDate())
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    const month = monthNames[date.getMonth()]
    return `${day} ${month} ${timeStr}`
}

export function formatTimeOnly(timestamp: string) {
    const date = new Date(timestamp)
    if (isNaN(date.getTime())) return timestamp
    const hours24 = date.getHours()
    const minutes = String(date.getMinutes()).padStart(2, "0")
    const ampm = hours24 >= 12 ? "PM" : "AM"
    let hours12 = hours24 % 12
    hours12 = hours12 === 0 ? 12 : hours12
    return `${hours12}:${minutes} ${ampm}`
}

export function formatSeparatorDate(timestamp: string) {
    const date = new Date(timestamp)
    if (isNaN(date.getTime())) return timestamp

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000)

    if (date >= startOfToday) return "Today"
    if (date >= startOfYesterday && date < startOfToday) return "Yesterday"

    const day = String(date.getDate()).padStart(2, "0")
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    const month = monthNames[date.getMonth()]
    const year = date.getFullYear()
    // include year only if not current year
    const yearStr = year === now.getFullYear() ? "" : ` ${year}`
    return `${day} ${month}${yearStr}`
}
