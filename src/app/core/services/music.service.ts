import { Injectable } from '@angular/core';
import { MusicPlaybackIntent, MusicResult, musicPlaybackIntents } from '../../models';
import { ApiService } from './api.service';

/**
 * Busqueda de musica contra la API de YouTube. Solo encapsula la llamada externa
 * y el mapeo de resultados; la reproduccion y el estado de UI viven en el
 * componente porque dependen del iframe del reproductor.
 */
@Injectable({ providedIn: 'root' })
export class MusicService {
  constructor(private readonly api: ApiService) {}

  async interpretControl(text: string, paused: boolean, signal: AbortSignal): Promise<MusicPlaybackIntent | null> {
    const response = await this.api.postJson<{ intent: string }>('/api/music/intent', { text, paused }, signal);
    return musicPlaybackIntents.find(intent => intent === response?.intent) ?? null;
  }

  async search(query: string, recommend = false): Promise<MusicResult[]> {
    const franchise = /^drag[oó]n\s*ball(?:\s+(?:z kai|z|gt|super|daima|kai))?$/i.test(query);
    const params = new URLSearchParams({ q: franchise ? `${query} opening` : query });
    if (recommend) params.set('recommend', 'true');
    const results = await this.api.getJson<MusicResult[]>(`/api/youtube/search?${params}`);
    return results.filter(({ title }) => {
      const music = /\b(?:openings?|endings?|banda sonora|soundtrack|ost|cover|audio|lyrics|letra|tema musical)\b/i.test(title);
      if (/\b(?:pel[ií]cula completa|full(?: length)? movie|saga .*completa|temporada\s*\d*\s*completa)\b/i.test(title)) {
        return false;
      }
      if (franchise || music) return music;
      return !/\b(?:episodio|cap[ií]tulo|episode)\s*#?\d+\b/i.test(title);
    });
  }
}
