import type { Metadata } from 'next';
import { GitSandbox } from '../../components/GitSandbox';

export const metadata: Metadata = {
  title: 'Git terminal sandbox · Ôn tập OOP Java',
  description: 'Vọc git bằng lệnh thật trên một repo Java giả lập: add, commit, branch, merge, conflict, push, pull.',
};

export default function Page() {
  return <GitSandbox />;
}
