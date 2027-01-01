import { TablePage, type TableSearch } from '../table-page';

export default function YearendGroupCalibrationPage({ searchParams }: { searchParams: TableSearch }) {
  return <TablePage seat="cg" searchParams={searchParams} />;
}
