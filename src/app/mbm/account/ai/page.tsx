import { Card, SubPage } from "@/mbm/components/AccountView";
import AiPrefs from "@/mbm/components/AiPrefs";
import { NeverSuggest } from "@/mbm/components/AiSwitch";
import { aiReady } from "@/mbm/ai";
import { mbm } from "@/mbm/supabase";
import AccountShell from "../shell";

export const metadata = { title: "AI" };

// What the AI does for you (094): suggest, or start jobs too; new jobs; never suggest.
export default function AiPage() {
  return (
    <AccountShell
      path="/account/ai"
      render={async () => {
        const client = await mbm();
        const res = await client.from("profiles").select("ai_mode, ai_new_jobs, ai_suggestions").maybeSingle();
        const old = res.error ? await client.from("profiles").select("ai_suggestions").maybeSingle() : null;
        const p = ((res.error ? old?.data : res.data) ?? {}) as { ai_mode?: "off" | "suggest" | "start" | null; ai_new_jobs?: boolean; ai_suggestions?: boolean };
        const mode = p.ai_mode ?? (p.ai_suggestions ? "suggest" : "off");
        const neverRes = await client.from("profiles").select("never_suggest").maybeSingle();
        const never = (neverRes.data as { never_suggest?: string[] } | null)?.never_suggest ?? [];
        const jobs = ((await client.from("activities").select("id, name, color").order("name")).data ?? []) as { id: string; name: string; color: string }[];
        return (
          <SubPage
            mark="ai"
            title="AI"
            note="Where you are, the time, your calendar and what you've done before, put together. Jobs you set to start at a place always come first. When you change or delete something it started, it learns from that."
          >
            <Card title="What AI does">
              <AiPrefs mode={mode} newJobs={p.ai_new_jobs ?? true} needsSql={!!res.error} ready={aiReady()} />
            </Card>
            <Card title="Never suggest" note="These jobs never show up in Right now?, notifications, or anything AI suggests or starts, here or on the phone.">
              <NeverSuggest jobs={jobs} chosen={never} needsSql={!!neverRes.error} />
            </Card>
          </SubPage>
        );
      }}
    />
  );
}
