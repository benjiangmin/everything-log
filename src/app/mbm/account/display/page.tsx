import ThemeChoice from "@/components/ui/ThemeChoice";
import { mbm } from "@/mbm/supabase";
import { Card, SubPage } from "@/mbm/components/AccountView";
import MapLookChoice from "@/mbm/components/MapLookChoice";
import MapPreview from "@/mbm/components/MapPreview";
import RouteColorChoice from "@/mbm/components/RouteColorChoice";
import AccountShell from "../shell";

export const metadata = { title: "Display" };

// Day / night, the map's look and your routes' color, with a preview: your latest route and its
// stops' buildings. Kept in this browser; the map ones also go to your profile, for the phone.
export default function DisplayPage() {
  return (
    <AccountShell
      path="/account/display"
      render={async () => {
        const client = await mbm();
        const { data: pts } = await client.from("points").select("lat, lng").order("at", { ascending: false }).limit(600);
        const route = ((pts ?? []) as { lat: number; lng: number }[]).reverse();
        const { data: vs } = await client.from("visits").select("outline").not("outline", "is", null).order("arrived_at", { ascending: false }).limit(4);
        const buildings = ((vs ?? []) as { outline: unknown }[])
          .map((v) => v.outline)
          .filter((o): o is [number, number][] => Array.isArray(o) && o.length >= 3);
        return (
          <SubPage mark="display" title="Display" note="How the site looks, and its maps.">
            <Card title="Day or night" note="Sun: dark from sunset to sunrise where you are.">
              <div className="max-w-sm">
                <ThemeChoice app="mbm" />
              </div>
            </Card>
            <Card title="Map" note="For every map here, and the map in the phone app. Your latest route, as it'll look:">
              <MapPreview route={route} buildings={buildings} />
              <div className="mt-5">
                <MapLookChoice detailed />
              </div>
              <h3 className="mt-6 text-sm font-semibold">Routes and buildings</h3>
              <p className="mt-0.5 text-sm text-muted">The color your routes and your places&apos; buildings are drawn in.</p>
              <div className="mt-3">
                <RouteColorChoice />
              </div>
            </Card>
          </SubPage>
        );
      }}
    />
  );
}
