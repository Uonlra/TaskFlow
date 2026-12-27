const guestWorkspaceRoutes = ["/dashboard", "/tasks", "/calendar", "/stats"];

export function isGuestWorkspaceRoute(pathname: string) {
  return guestWorkspaceRoutes.some(
    (route) => pathname === route || (route === "/tasks" && pathname.startsWith(`${route}/`)),
  );
}

export function getAuthReturnPath(value: string | null) {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\") || /\s/.test(value))
    return "/dashboard";
  return value;
}
