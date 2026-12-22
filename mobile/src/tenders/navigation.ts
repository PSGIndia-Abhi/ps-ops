import type { NavigatorScreenParams } from '@react-navigation/native';

export type TenderTabParamList = {
  Home: undefined;
  /** `stage`: one stage, or 'ACTIVE'; `at` forces a refresh when the same tab is re-opened from Home. */
  Tenders: { stage?: string; at?: number } | undefined;
  /** Centre "+" slot for the tender person - never shown; tapping it opens TenderForm. */
  NewTenderTab: undefined;
  /** Closed tenders: Won, Lost, Not Bidding, Cancelled. */
  Results: undefined;
  /** "Profile" slot - never shown; tapping it opens Switch app / the profile. */
  Me: undefined;
};

export type TenderStackParamList = {
  TenderTabs: NavigatorScreenParams<TenderTabParamList> | undefined;
  TenderDetail: { tenderId: string };
  /** `editId` edits that tender; nothing = a new one. */
  TenderForm: { editId?: string } | undefined;
  TenderSubmit: { tenderId: string };
  TenderStage: { tenderId: string };
  /** The Tender app's own profile (bottom bar "Profile", avatar's "View profile"). */
  Profile: undefined;
};
