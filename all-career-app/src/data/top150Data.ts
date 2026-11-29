import snapshot from './topInterview150.json';
export interface Top150Problem {
  id: number;
  title: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  topic: string;
  topics: string[];
  url: string;
}
export const top150Data = snapshot.problems as Top150Problem[];
export const top150Source = snapshot.source_url;
