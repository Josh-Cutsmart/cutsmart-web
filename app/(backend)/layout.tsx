import { AuthProvider } from "@/lib/auth-context";

// CutSmart Admin, the back end: signed in with the same account as the app, but without the app's own sidebar and tabs.
export default function BackendLayout({ children }: { children: React.ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}
