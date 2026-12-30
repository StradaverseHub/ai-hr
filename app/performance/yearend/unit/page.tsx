import { TablePage, type TableSearch } from '../table-page';

export default function YearendUnitCalibrationPage({ searchParams }: { searchParams: TableSearch }) {
  return <TablePage seat="bu" searchParams={searchParams} />;
}
