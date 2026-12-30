export type JoinedScope = {
  id: string; cycleName: string; leadName: string; leadCeo: string | null; units: string[]; lock: 'open' | 'partial' | 'locked';
  people: { id: string; name: string; unit: string; performance: string | null; potential: string | null }[];
};
