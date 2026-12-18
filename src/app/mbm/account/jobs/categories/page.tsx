import JobsFrame from "../load";

export const metadata = { title: "Categories" };

// Settings → Jobs → Categories: each one's color and the settings its jobs follow.
export default function CategoriesPage() {
  return <JobsFrame view="categories" next="/account/jobs/categories" />;
}
