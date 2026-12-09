// Kiểu dữ liệu dùng chung giữa trình duyệt (src/) và máy chủ (worker/).

export type MediaKind = "video" | "audio" | "image";

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  mime: string;
  size: number;
  /** giây (ảnh = 0) */
  duration: number;
  width: number;
  height: number;
  created_at: number;
}

/** Một đoạn trên rãnh video chính. Các đoạn nối tiếp nhau theo thứ tự mảng. */
export interface VideoClip {
  id: string;
  mediaId: string;
  /** điểm bắt đầu trong file gốc (giây) */
  in: number;
  /** điểm kết thúc trong file gốc (giây). Với ảnh: thời lượng hiển thị. */
  out: number;
  /** tốc độ phát, 1 = bình thường */
  speed: number;
  /** âm lượng tiếng gốc của đoạn, 0..2 */
  volume: number;
}

export type TextPosition = "top" | "center" | "bottom";

export interface TextOverlay {
  id: string;
  text: string;
  /** thời điểm trên timeline (giây) */
  start: number;
  end: number;
  position: TextPosition;
  /** cỡ chữ theo % chiều cao khung hình */
  size: number;
  color: string;
  /** true nếu là phụ đề tự động */
  subtitle: boolean;
}

export interface MusicTrack {
  id: string;
  mediaId: string;
  /** vị trí bắt đầu trên timeline (giây) */
  start: number;
  /** bỏ qua bao nhiêu giây đầu của file nhạc */
  offset: number;
  volume: number;
}

export type Aspect = "9:16" | "16:9" | "1:1";
export type Transition = "none" | "fade";

export interface ProjectData {
  aspect: Aspect;
  transition: Transition;
  clips: VideoClip[];
  texts: TextOverlay[];
  music: MusicTrack[];
}

export interface Project {
  id: string;
  name: string;
  data: ProjectData;
  updated_at: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updated_at: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
}

export const emptyProjectData = (): ProjectData => ({
  aspect: "9:16",
  transition: "none",
  clips: [],
  texts: [],
  music: [],
});
