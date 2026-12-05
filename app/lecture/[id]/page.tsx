import { notFound } from 'next/navigation';
import { LectureView } from '../../../components/LectureView';
import { BY_ID, LECTURES } from '../../../lib/data';

export const dynamicParams = false;

export function generateStaticParams() {
  return LECTURES.map((l) => ({ id: l.id }));
}

export default async function LecturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lecture = BY_ID[id];
  if (!lecture) notFound();
  return <LectureView lecture={lecture} />;
}
