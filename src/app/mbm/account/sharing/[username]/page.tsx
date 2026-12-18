import { notFound } from "next/navigation";
import { SubPage } from "@/mbm/components/AccountView";
import { ExceptionEditor } from "@/mbm/components/ShareExceptions";
import { loadExceptions, loadSocial } from "../../../social/actions";
import AccountShell from "../../shell";

export const metadata = { title: "Exception" };

// What others see → one person's exceptions.
export default function ExceptionPage({ params }: { params: Promise<{ username: string }> }) {
  return (
    <AccountShell
      path="/account/sharing"
      render={async () => {
        const { username } = await params;
        const key = decodeURIComponent(username).toLowerCase();
        const [people, social] = await Promise.all([loadExceptions(), loadSocial()]);
        const person = people?.find((p) => p.username?.toLowerCase() === key || p.id === key);
        if (!person) notFound();
        return (
          <SubPage
            mark="sharing"
            title={`What ${person.name ?? person.username} sees`}
            note="Show or hide each part for just them. As set: what your settings give them anyway."
            back={{ href: "/account/sharing", label: "What others see" }}
          >
            <ExceptionEditor person={person} share={social.ok ? (social.social.me?.share ?? {}) : {}} />
          </SubPage>
        );
      }}
    />
  );
}
