import JobsFrame from "../../load";

export const metadata = { title: "Category" };

// Settings → Jobs → Categories → one category's settings ("new": adding one).
export default async function CategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JobsFrame view={{ category: id }} next={`/account/jobs/categories/${id}`} />;
}
