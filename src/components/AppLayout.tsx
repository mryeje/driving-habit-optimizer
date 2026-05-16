import { Link, Outlet } from "@tanstack/react-router";
import { Gauge, Map, Lightbulb, Settings as SettingsIcon } from "lucide-react";

const nav: Array<{ to: "/" | "/trips" | "/insights" | "/settings"; label: string; icon: typeof Gauge; exact?: boolean }> = [
  { to: "/", label: "Dashboard", icon: Gauge, exact: true },
  { to: "/trips", label: "Trips", icon: Map },
  { to: "/insights", label: "Insights", icon: Lightbulb },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

export function AppLayout({ children }: { children?: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex">
        <aside className="hidden md:flex w-60 flex-col border-r border-border bg-card min-h-screen p-5 gap-2">
          <div className="mb-6">
            <div className="text-lg font-semibold tracking-tight">Driving Habit</div>
            <div className="text-sm text-muted-foreground">Optimizer</div>
          </div>
          {nav.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: n.exact }}
              activeProps={{ className: "bg-accent text-accent-foreground" }}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              <n.icon className="h-4 w-4" />
              {n.label}
            </Link>
          ))}
        </aside>

        <div className="flex-1 min-w-0">
          <header className="md:hidden border-b border-border bg-card px-4 py-3 flex items-center justify-between">
            <div className="font-semibold">Driving Habit Optimizer</div>
          </header>
          <nav className="md:hidden flex gap-1 border-b border-border bg-card px-2 py-2 overflow-x-auto">
            {nav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                activeOptions={{ exact: n.exact }}
                activeProps={{ className: "bg-accent text-accent-foreground" }}
                className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground"
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </Link>
            ))}
          </nav>
          <main className="p-6 md:p-10 max-w-6xl mx-auto">
            {children ?? <Outlet />}
          </main>
        </div>
      </div>
    </div>
  );
}
