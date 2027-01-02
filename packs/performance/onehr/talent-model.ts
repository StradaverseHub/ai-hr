export type PromotionNomination = { userId: string; grade: string; title: string; reason: string; at: string };
export type TalentActions = {
  pip: boolean; pipReason: string;
  promotion: boolean; promotionReason: string; confirmedGrade: string; confirmedTitle: string;
  specialReward: boolean; specialRewardReason: string;
  nominations: PromotionNomination[];
};
export function emptyTalentActions(): TalentActions {
  return { pip: false, pipReason: '', promotion: false, promotionReason: '', confirmedGrade: '', confirmedTitle: '', specialReward: false, specialRewardReason: '', nominations: [] };
}
