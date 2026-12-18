import Link from "next/link";
import ShareSettings from "@/mbm/components/ShareSettings";
import { Card, SubPage } from "@/mbm/components/AccountView";
import { loadExceptions, loadSocial, myProfile, pinOptions } from "../../social/actions";
import { mbmTz } from "@/mbm/data";
import { dayKeyOf } from "@/mbm/time";
import AccountShell from "../shell";

export const metadata = { title: "What others see" };

export default function SharingPage() {
  return (
    <AccountShell
      path="/account/sharing"
      wide
      render={async () => {
        const [social, me, options, exceptions] = await Promise.all([loadSocial(), myProfile().catch(() => null), pinOptions().catch(() => ({ jobs: [], categories: [], places: [], apps: [] })), loadExceptions().catch(() => null)]);
        const today = dayKeyOf(new Date(), mbmTz());
        const mine = social.ok ? social.social.me : null;
        return (
          <SubPage mark="sharing"
            title="What others see"
            note={
              <>
                Your name and picture always show. Private jobs show as Busy, you can set that on the{" "}
                <Link href="/account/jobs" className="underline underline-offset-2 hover:text-ink">
                  Jobs and categories
                </Link>{" "}
                page.
              </>
            }
          >
            {social.ok ? (
              <ShareSettings username={mine?.username ?? null} share={mine?.share ?? {}} pinned={mine ? social.social.pinned : []} today={today} me={me} tz={mbmTz()} renderedAt={await loadedAt()} options={options} exceptions={exceptions} />
            ) : (
              <Card>
                <p className="text-sm text-muted">{social.message}</p>
              </Card>
            )}
          </SubPage>
        );
      }}
    />
  );
}

// (Outside the page: it reads the clock.)
async function loadedAt() {
  return Date.now();
}
