import { TablePage, type TableSearch } from '../table-page';

/** The BG CEO's calibration table. */
export default function Page({ searchParams }: { searchParams: TableSearch }) {
  return <TablePage seat="bg" searchParams={searchParams} />;
}
