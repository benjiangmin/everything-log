import { Card, SubPage } from "@/mbm/components/AccountView";
import { UntrackedAfter } from "@/mbm/components/AiSwitch";
import Link from "next/link";
import { mbm } from "@/mbm/supabase";
import AccountShell from "../shell";

export const metadata = { title: "Notifications" };

export default function NotificationsPage() {
  return (
    <AccountShell
      path="/account/notifications"
      render={async () => {
        const afterRes = await (await mbm()).from("profiles").select("untracked_after_min").maybeSingle();
        const after = (afterRes.data as { untracked_after_min?: number | null } | null)?.untracked_after_min ?? null;
        return (
          <SubPage
            mark="notifications"
            title="Notifications"
            note={
              <>
                The nudges you get on the phone and here. What AI suggests or starts is under{" "}
                <Link href="/account/ai" className="underline underline-offset-2 hover:text-ink">
                  AI
                </Link>
                .
              </>
            }
          >
            <Card title="When you're untracked" note="Your phone asks what you're doing once nothing's been running this long. Quiet hours on the phone still apply.">
              <UntrackedAfter value={after} needsSql={!!afterRes.error} />
            </Card>
          </SubPage>
        );
      }}
    />
  );
}
