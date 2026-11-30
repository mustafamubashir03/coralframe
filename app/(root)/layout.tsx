import React from 'react'
import { TopNav } from "@/app/modules/workflows/components/top-nav"
import { DashboardRail } from "@/app/modules/workflows/components/dashboard-rail"

// Synchronous shell so Cache Components can prerender it. TopNav and
// DashboardRail live here — not in the pages — so the shared chrome stays
// mounted across client navigations instead of being remounted (and
// re-rendered) on every tab switch. Only the active rail icon and the
// breadcrumb trail re-render when the path changes.
const AppLayout = ({ children }: {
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
            <TopNav />
            <div className="flex min-h-0 flex-1">
                <DashboardRail />
                <main id="main-content" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
                    {children}
                </main>
            </div>
        </div>
    )
}

export default AppLayout
