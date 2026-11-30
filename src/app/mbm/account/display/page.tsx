import ThemeChoice from "@/components/ui/ThemeChoice";
import { Card, SubPage } from "@/mbm/components/AccountView";
import MapLookChoice from "@/mbm/components/MapLookChoice";
import AccountShell from "../shell";

export const metadata = { title: "Display" };

// Day / night, and the map's look. Both kept in this browser; the map's look also goes to your
// profile, for the phone app's map.
export default function DisplayPage() {
  return (
    <AccountShell
      path="/account/display"
      render={async () => (
        <SubPage mark="display" title="Display" note="How the site looks, and its maps.">
          <Card title="Day or night" note="Sun: dark from sunset to sunrise where you are.">
            <div className="max-w-sm">
              <ThemeChoice app="mbm" />
            </div>
          </Card>
          <Card title="Map" note="For every map here, and the map in the phone app.">
            <MapLookChoice detailed />
          </Card>
        </SubPage>
      )}
    />
  );
}
