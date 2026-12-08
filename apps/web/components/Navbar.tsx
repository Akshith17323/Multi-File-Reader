"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { LogOut, Menu, X } from "lucide-react";
import { apiClient } from "@/services/apiClient";
import { clearAuthSession } from "@/utils/authSession";
import ThemeToggle from "./ThemeToggle";
import Brand from "./ui/Brand";

export default function Navbar() {
    const router = useRouter();
    const pathname = usePathname();
    const [user, setUser] = useState<string | null>(null);
    const [isOpen, setIsOpen] = useState(false);

    useEffect(() => {
        const checkUser = () => {
            const storedUser = localStorage.getItem("user");
            const token = localStorage.getItem("token");
            if (storedUser && token) {
                setUser(storedUser);
            } else {
                setUser(null);
                if (storedUser) {
                    localStorage.removeItem("user");
                }
            }
        };

        checkUser();
        window.addEventListener("auth-change", checkUser);
        window.addEventListener("storage", checkUser);

        return () => {
            window.removeEventListener("auth-change", checkUser);
            window.removeEventListener("storage", checkUser);
        };
    }, []);

    const handleLogout = async () => {
        try {
            await apiClient.logout();
        } catch (error) {
            console.error("Logout failed", error);
        } finally {
            clearAuthSession();
            router.push("/auth/login");
        }
    };

    if (!pathname) return null;

    if (pathname.includes("/auth/") || pathname === "/reader" || pathname.startsWith("/reader/")) {
        return null;
    }

    return (
        <nav aria-label="Main navigation" className="sticky top-3 z-50 mx-auto mt-3 w-[calc(100%-2rem)] max-w-[1440px] shrink-0 sm:w-[calc(100%-3rem)] lg:w-[calc(100%-6rem)]">
            <div className="mfr-panel rounded-xl px-4 py-2.5 sm:px-5">
                <div className="mfr-window-header flex items-center justify-between">
                    <Brand href={user ? "/files" : "/"} />

                    {/* Desktop Menu */}
                    <div className="hidden md:flex items-center gap-3">
                        <Link
                            href="/files"
                            aria-current={pathname === "/files" ? "page" : undefined}
                            className={`relative text-sm font-medium py-1.5 px-2.5 rounded-lg transition-colors ${pathname === '/files'
                                ? 'text-foreground bg-surface-hover'
                                : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
                                }`}
                        >
                            Library
                            {pathname === '/files' && (
                                <span className="absolute bottom-0 left-2.5 right-2.5 h-0.5 bg-primary" />
                            )}
                        </Link>

                        <Link
                            href="/bookmarks"
                            aria-current={pathname === "/bookmarks" ? "page" : undefined}
                            className={`relative text-sm font-medium py-1.5 px-2.5 rounded-lg transition-colors ${pathname === '/bookmarks'
                                ? 'text-foreground bg-surface-hover'
                                : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
                                }`}
                        >
                            Bookmarks
                            {pathname === '/bookmarks' && (
                                <span className="absolute bottom-0 left-2.5 right-2.5 h-0.5 bg-primary" />
                            )}
                        </Link>

                        <div className="h-4 w-px bg-border-subtle" />

                        <ThemeToggle />

                        <div className="h-4 w-px bg-border-subtle" />

                        {user ? (
                            <div className="relative group/user">
                                <button className="flex max-w-52 items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg hover:bg-surface-hover transition-colors">
                                    <div className="w-6 h-6 rounded-md bg-primary flex items-center justify-center text-on-primary font-medium text-xs">
                                        {user.charAt(0).toUpperCase()}
                                    </div>
                                    <span className="truncate text-sm font-medium text-foreground">{user}</span>
                                </button>

                                <div className="absolute right-0 top-full mt-2 w-44 bg-surface border border-border-subtle rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.06)] dark:shadow-none opacity-0 invisible group-hover/user:opacity-100 group-hover/user:visible group-focus-within/user:opacity-100 group-focus-within/user:visible transition-[opacity,transform] duration-150 origin-top-right p-1.5 z-50">
                                    <button
                                        onClick={handleLogout}
                                        className="w-full flex items-center gap-2 px-2.5 py-2 text-sm font-medium text-foreground-muted hover:text-foreground hover:bg-surface-hover rounded-lg transition-colors"
                                    >
                                        <LogOut size={16} strokeWidth={1.5} />
                                        Sign out
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <Link
                                href="/auth/login"
                                className="text-sm font-medium text-foreground-muted hover:text-foreground px-2.5 py-1.5 rounded-lg hover:bg-surface-hover transition-colors"
                            >
                                Log in
                            </Link>
                        )}
                    </div>

                    {/* Mobile menu button */}
                    <div className="flex md:hidden items-center gap-2">
                        <ThemeToggle />

                        <button
                            type="button"
                            aria-label={isOpen ? "Close navigation menu" : "Open navigation menu"}
                            aria-expanded={isOpen}
                            aria-controls="mobile-navigation"
                            onClick={() => setIsOpen(!isOpen)}
                            className="mfr-icon-button h-9 w-9"
                        >
                            {isOpen ? <X size={18} strokeWidth={1.5} /> : <Menu size={18} strokeWidth={1.5} />}
                        </button>
                    </div>
                </div>

                {/* Mobile Menu */}
                {isOpen && (
                    <div id="mobile-navigation" className="md:hidden mt-3 pt-3 border-t border-border-subtle space-y-2">
                        <Link
                            href="/files"
                            onClick={() => setIsOpen(false)}
                            className="block px-3 py-2.5 text-sm text-foreground font-medium bg-surface hover:bg-surface-hover rounded-lg border border-border-subtle transition-colors"
                        >
                            Library
                        </Link>
                        <Link
                            href="/bookmarks"
                            onClick={() => setIsOpen(false)}
                            className="block px-3 py-2.5 text-sm text-foreground font-medium bg-surface hover:bg-surface-hover rounded-lg border border-border-subtle transition-colors"
                        >
                            Bookmarks
                        </Link>
                        {user ? (
                            <div className="space-y-2 pt-1">
                                <div className="px-3 py-2 flex items-center gap-2.5 text-foreground-muted bg-surface-hover rounded-lg border border-border-subtle">
                                    <div className="w-6 h-6 rounded-md bg-primary flex items-center justify-center text-on-primary font-medium text-xs">
                                        {user.charAt(0).toUpperCase()}
                                    </div>
                                    <span className="text-sm">Signed in as <span className="text-foreground font-medium">{user}</span></span>
                                </div>
                                <button
                                    onClick={handleLogout}
                                    className="mfr-button-secondary w-full"
                                >
                                    <LogOut size={16} strokeWidth={1.5} />
                                    Sign out
                                </button>
                            </div>
                        ) : (
                            <Link
                                href="/auth/login"
                                className="mfr-button-primary w-full"
                            >
                                Log in
                            </Link>
                        )}
                    </div>
                )}
            </div>
        </nav>
    );
}
