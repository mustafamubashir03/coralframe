import React from 'react'

// Full-screen frame for the canvas editor — deliberately NO shared chrome.
// The editor renders its own TopNav (save indicator, run controls, rename),
// so the (root) layout can't be reused here without double navigation.
const EditorLayout = ({ children }: {
    children: React.ReactNode
}) => {
    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground selection:bg-primary selection:text-primary-foreground">
            <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
            >
                Skip to content
            </a>
            <main id="main-content" className="min-h-0 min-w-0 flex-1 overflow-hidden">
                {children}
            </main>
        </div>
    )
}

export default EditorLayout
