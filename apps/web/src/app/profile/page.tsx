import { redirect } from "next/navigation";

// Account settings now live at /settings. Old links to /profile are sent there.
export default function ProfileRedirect() {
  redirect("/settings");
}
