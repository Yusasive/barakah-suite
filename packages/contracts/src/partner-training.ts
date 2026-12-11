// The partner hub's short training: five topics, each with Barakah Suite's YouTube videos. The first video of a
// topic is the one a partner must watch (at least TRAINING_WATCH_PCT of it) before the training can be completed;
// the others are optional. The API checks the same list, so swap in a dedicated video per topic here when made.

export const TRAINING_WATCH_PCT = 80;

export interface TrainingVideo {
  id: string;
  title: string;
}

export interface TrainingTopic {
  key: string;
  title: string;
  videos: [TrainingVideo, ...TrainingVideo[]];
}

export const TRAINING_TOPICS: TrainingTopic[] = [
  {
    key: 'accounting',
    title: 'Accounting, invoices and the bank match',
    videos: [
      { id: 'k7Qo48ntYCA', title: 'Creating invoices' },
      { id: '6l-mFfZ5XXs', title: 'Recording payment for sales invoices' },
      { id: 'NWsgkugGzzw', title: 'Adding customers' },
      { id: 'xaeDek8RiuI', title: 'Reports' },
    ],
  },
  {
    key: 'sales',
    title: 'Sales, stock and delivery',
    videos: [
      { id: '3CRcKzK_rww', title: 'Inventory management' },
      { id: 'rri86mdUxw4', title: 'Waybills' },
      { id: 'fuySjpsFvL0', title: 'CRM' },
    ],
  },
  {
    key: 'staff',
    title: 'Staff and payroll',
    videos: [
      { id: '7Zt00i2HWIA', title: 'HR management' },
      { id: '0F0SvSVIj9w', title: 'Payroll' },
    ],
  },
  {
    key: 'halal',
    title: 'Zakah, waqf and halal finance',
    videos: [
      { id: 'MNO-mxXa-f4', title: 'Barakah Suite intro' },
      { id: 'sNlHS0AS5og', title: 'Barakah Suite reveal' },
    ],
  },
  {
    key: 'ethics',
    title: 'Selling ethically: the right business, the right plan, no pressure',
    videos: [
      { id: 'SVzdkUNXJQw', title: 'Registration walkthrough' },
      { id: 'a0oa5M_Micc', title: 'Registration on a phone' },
      { id: 'fi8pxhpYZps', title: 'Setting up your organisation' },
    ],
  },
];

/** every video in the training, required or not */
export const TRAINING_VIDEO_IDS: string[] = TRAINING_TOPICS.flatMap((t) =>
  t.videos.map((v) => v.id),
);

/** the video each topic requires */
export const REQUIRED_TRAINING_VIDEO_IDS: string[] = TRAINING_TOPICS.map((t) => t.videos[0].id);
