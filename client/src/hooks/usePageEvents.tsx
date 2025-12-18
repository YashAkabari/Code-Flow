import { useSettings } from "@/context/SettingContext"
import { useAppContext } from "@/context/AppContext"
import { useEffect } from "react"

function usePageEvents() {
    const { fontSize, setFontSize } = useSettings()

    const { drawingDirty, fileDirty } = useAppContext()

    useEffect(() => {
        const beforeUnloadHandler = (e: BeforeUnloadEvent) => {
            if (drawingDirty || fileDirty) {
                const msg = "Changes you made may not be saved"
                e.preventDefault()
                e.returnValue = msg
                return msg
            }
            return undefined
        }

        window.addEventListener("beforeunload", beforeUnloadHandler)
        return () => window.removeEventListener("beforeunload", beforeUnloadHandler)
    }, [drawingDirty, fileDirty])

    useEffect(() => {
        const handleWheel = (e: any) => {
            if (e.ctrlKey) {
                // Prevent default browser zoom behavior
                e.preventDefault()
                if (!e.target.closest(".cm-editor")) return
                if (e.deltaY > 0) {
                    setFontSize(Math.max(fontSize - 1, 12))
                } else {
                    setFontSize(Math.min(fontSize + 1, 24))
                }
            }
        }

        window.addEventListener("wheel", handleWheel, { passive: false })

        return () => {
            window.removeEventListener("wheel", handleWheel)
        }
    }, [fontSize, setFontSize])
}

export default usePageEvents
