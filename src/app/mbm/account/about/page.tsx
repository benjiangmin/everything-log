import { mbm } from "@/mbm/supabase";
import { mbmTz } from "@/mbm/data";
import type { Profile } from "@/mbm/life";
import AboutYouForm from "@/mbm/components/AboutYouForm";
import { SubPage } from "@/mbm/components/AccountView";
import AccountShell from "../shell";

export const metadata = { title: "About you" };

export default function AboutPage() {
  return (
    <AccountShell
      path="/account/about"
      render={async () => {
        const client = await mbm();
        // (Newest columns first; older setups fall back to what they have.)
        let res = await client.from("profiles").select("name, birthday, sex, race, state, education, smoking, exercise, height_in, weight_lb, skipped").maybeSingle();
        if (res.error) res = await client.from("profiles").select("name, birthday, sex, race, state, education, smoking, exercise, skipped").maybeSingle();
        if (res.error) res = await client.from("profiles").select("name, birthday, sex, race, state, skipped").maybeSingle();
        // (Your sleep, from what you've tracked: the last 30 days, as the Future page reads it.)
        const avg = await client.rpc("daily_averages", { p_days: 30, p_tz: mbmTz() });
        const a = avg.error ? null : (avg.data as { days: number; perDay: Record<string, number> } | null);
        const sleep = a && a.days >= 7 && a.perDay.Sleep ? { perDay: a.perDay.Sleep, days: a.days } : null;
        return (
          <SubPage mark="about" title="About you" note="Used on the Future page, to pick the right life table. All optional.">
            <AboutYouForm profile={(res.data as Profile | null) ?? null} sleep={sleep} split />
          </SubPage>
        );
      }}
    />
  );
}
