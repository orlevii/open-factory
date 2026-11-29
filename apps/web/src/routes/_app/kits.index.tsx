import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PageBody } from "@/components/page-header";
import { kitsQueryOptions } from "@/features/kits/api";
import { KitList } from "@/features/kits/kit-list";
import { KitsHeader } from "@/features/kits/kits-header";

export const Route = createFileRoute("/_app/kits/")({
  component: KitsPage,
});

function KitsPage() {
  const { data, isError } = useQuery(kitsQueryOptions);
  return (
    <>
      <KitsHeader />
      <PageBody>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {isError && !data && (
            <p role="alert" className="text-sm text-muted-foreground">
              Couldn't load kits.
            </p>
          )}
          {data && <KitList kits={data.kits} />}
        </div>
      </PageBody>
    </>
  );
}
