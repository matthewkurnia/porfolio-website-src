import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
    title: "Matthew Kurnia",
    description: "Portfolio of Matthew Kurnia.",
};

export const viewport: Viewport = {
    themeColor: "#0e0f12",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    return (
        <html lang="en">
            <body>{children}</body>
        </html>
    );
}
