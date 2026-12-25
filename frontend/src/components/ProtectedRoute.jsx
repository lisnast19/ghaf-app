import { lazy, Suspense, useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import apiClient from "../api/client";
import { useAuth } from "../context/AuthContext";
import { canOpen } from "./Sidebar";

const Landing = lazy(() => import("../pages/Landing"));

export default function ProtectedRoute() {
  const { isAuthenticated, user, updateUser } = useAuth();
  const { pathname } = useLocation();

  // Refresh the signed-in user once per load: picks up role / facility changes made by a Super Admin
  useEffect(() => {
    if (isAuthenticated) apiClient.get("/auth/me").then((r) => updateUser(r.data)).catch(() => {});
  }, [isAuthenticated, updateUser]);

  if (!isAuthenticated) {
    // Visitors who open the site's front door see the public page; every other page asks them to sign in
    if (pathname === "/") return <Suspense fallback={null}><Landing /></Suspense>;
    return <Navigate to="/login" replace />;
  }
  if (user && !canOpen(pathname, user)) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
