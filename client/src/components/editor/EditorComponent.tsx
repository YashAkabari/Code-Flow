import { useFileSystem } from "@/context/FileContext"
import useResponsive from "@/hooks/useResponsive"
import cn from "classnames"
import { useCallback, useEffect, useRef, useState } from "react"
import toast from "react-hot-toast"
import screenfull from "screenfull"
import Editor from "./Editor"
import FileTab from "./FileTab"

function EditorComponent({ readOnly, embedded }: { readOnly?: boolean; embedded?: boolean }) {
    const { openFiles } = useFileSystem()
    const { minHeightReached } = useResponsive()
    const fullscreenRef = useRef<HTMLElement | null>(null)
    const [isFullscreen, setIsFullscreen] = useState(false)

    const toggleFullscreen = useCallback(() => {
        const el = fullscreenRef.current
        if (!el) return

        // Prefer screenfull (handles vendor prefixes + consistent API)
        if (screenfull.isEnabled) {
            if (screenfull.isFullscreen) {
                void screenfull.exit().catch(() => toast.error("Failed to exit fullscreen"))
            } else {
                void screenfull
                    .request(el)
                    .catch(() => toast.error("Fullscreen was blocked by the browser"))
            }
            return
        }

        // Fallback to native Fullscreen API (in case screenfull can’t detect it)
        const anyEl = el as any
        const anyDoc = document as any
        try {
            if (anyDoc.fullscreenElement) {
                if (typeof anyDoc.exitFullscreen === "function") {
                    void anyDoc.exitFullscreen()
                }
            } else if (typeof anyEl.requestFullscreen === "function") {
                void anyEl.requestFullscreen()
            } else {
                toast.error("Fullscreen is not supported in this browser")
            }
        } catch {
            toast.error("Fullscreen was blocked by the browser")
        }
    }, [])

    useEffect(() => {
        if (!screenfull.isEnabled) return
        const onChange = () => setIsFullscreen(screenfull.isFullscreen)
        screenfull.on("change", onChange)
        onChange()
        return () => {
            screenfull.off("change", onChange)
        }
    }, [])

    if (openFiles.length <= 0) {
        return (
            <div className="flex h-full w-full items-center justify-center">
                <h1 className="text-xl text-white">
                    No file is currently open.
                </h1>
            </div>
        )
    }

    return (
        <main
            ref={fullscreenRef as any}
            className={cn(
                "flex w-full flex-col overflow-hidden min-h-0",
                embedded
                    ? "h-full"
                    : {
                          "h-screen": isFullscreen,
                          "md:h-screen": !isFullscreen,
                          "h-[calc(100vh-50px)]": !isFullscreen && !minHeightReached,
                          "h-full": !isFullscreen && minHeightReached,
                      },
            )}
        >
            <FileTab onToggleFullscreen={toggleFullscreen} isFullscreen={isFullscreen} readOnly={readOnly} />
            <div className="flex-1 min-h-0">
                <Editor readOnly={readOnly} />
            </div>
        </main>
    )
}

export default EditorComponent
