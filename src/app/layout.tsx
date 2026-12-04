import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VINXA Web · Live Meeting Notes & AI Minutes",
  description:
    "Record or stream your meeting, transcribe speakers in real time, and generate structured notes automatically.",
  applicationName: "VINXA Web",
  appleWebApp: {
    capable: true,
    title: "VINXA Web",
    statusBarStyle: "black-translucent",
  },
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('theme');if(t)document.documentElement.setAttribute('data-theme',t);}catch(e){}",
          }}
        />
        {children}
      </body>
    </html>
  );
}
