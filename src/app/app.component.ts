import { AfterViewInit, Component, ElementRef, NgZone, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HostListener } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { environment } from '../environments/environment';
import {
  AuthForm,
  AuthMode,
  AuthUser,
  EmergencyContact,
  GoogleCredentialResponse,
  GoogleIdentity,
  Medication,
  MusicCommand,
  MusicResult,
  ProfileSummary,
  RecognitionPurpose,
  SeniorProfile,
  SpeechRecognitionConstructor,
  SpeechRecognitionEventLike,
  SpeechRecognitionInstance,
} from './models';
import { ApiService, AuthService, MusicService, ProfileService } from './core/services';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements AfterViewInit {
  @ViewChild('googleButton') private googleButton?: ElementRef<HTMLDivElement>;
  @ViewChild('musicFrame') private musicFrame?: ElementRef<HTMLIFrameElement>;
  @ViewChild('musicResultsList') private musicResultsList?: ElementRef<HTMLUListElement>;

  private readonly apiUrl = `${environment.apiBaseUrl}/api/gemini`;
  private recognition: SpeechRecognitionInstance | null = null;
  private musicMicrophone: MediaStreamTrack | null = null;
  private musicMicrophoneRequest: Promise<MediaStream> | null = null;
  private musicMicrophoneUnavailable = false;
  private musicIntentController: AbortController | null = null;
  private resumeVoiceAfterPanel = false;
  private voiceGeneration = 0;
  private pendingPromptController: AbortController | null = null;
  private listenIgnoreUntil = 0;
  private speechInterrupted = false;
  private pauseTimer: number | null = null;
  private readonly speechPauseMs = 1600;
  private speechFragments: Array<{ text: string; alternatives: string[] }> = [];
  private recognitionRestartTimer: number | null = null;
  private interruptionDetectionTimer: number | null = null;
  private speechMouthTimer: number | null = null;
  private reminderTimer: number | null = null;
  private reminderRepeatTimer: number | null = null;
  private reminderSpeaking = false;
  private reminderAudio: AudioContext | null = null;
  private readonly pendingReminders: Array<{ title: string; message: string; time: string }> = [];
  private readonly triggeredReminders = new Set<string>();
  private pendingProfileAfterReauth: { profile: SeniorProfile; profileId: number | null; email: string } | null = null;

  recognizing = false;
  isSpeaking = false;
  speechMouthOpen = false;
  isThinking = false;
  conversationEnabled = false;
  assistantSpeechPhase: 'idle' | 'started' | 'paused' | 'ended' | 'interrupted' = 'idle';
  userSpeechPhase: 'idle' | 'speaking' | 'paused' | 'ended' | 'interrupted' = 'idle';
  status = 'microfono apagado';
  transcript = '';
  reply = '';
  showCaptions = true;
  selectedPanel: 'transcript' | 'music' = 'transcript';
  selectedView: 'registro' | 'asistente' = 'asistente';
  settingsOpen = false;
  managerOpen = false;
  profileSelectionOpen = false;
  settingsUnlockOpen = false;
  settingsUnlockTarget: 'settings' | 'manager' | 'profile' | 'logout' = 'settings';
  pendingProfileSwitchId: number | null = null;
  settingsFromManager = false;
  settingsPassword = '';
  settingsUnlockMessage = '';
  deleteProfileId: number | null = null;
  deleteProfilePassword = '';
  deleteProfileError = '';
  deletingProfile = false;
  currentProfileStep = 0;
  readonly profileSteps = [
    'Datos',
    'Salud',
    'Preferencias',
    'Notas',
    'Emergencia',
  ];
  profileSaved = false;
  profileSaving = false;
  profileSaveError = '';
  profiles: ProfileSummary[] = [];
  activeProfileId: number | null = null;
  profileSwitchingId: number | null = null;
  profileManagerError = '';
  musicResults: MusicResult[] = [];
  musicRecommendation: MusicResult | null = null;
  musicQuery = '';
  musicLoading = false;
  musicError = '';
  readonly musicSearchQuestion = '¿Qué música deseas escuchar? Dime el nombre de un artista, un género o lo que quieres buscar.';
  private awaitingMusicQuery = false;
  private musicSearchId = 0;
  currentVideoId = '';
  showMusicPanel = false;
  musicVolume = 50;
  musicPaused = false;
  musicTrackTitle = '';
  musicPlaybackStatus = '';
  musicPlaybackError = '';
  private playbackAttempt = 0;
  private musicFrameReady = false;
  private pendingMusicPaused: boolean | null = null;
  musicElapsed = 0;
  musicDuration = 0;
  musicSeekPreview: number | null = null;
  musicIsLive = false;
  private musicProgressVideoId = '';
  private musicProgressSession = 0;
  private readonly youtubePlayerOrigin = 'https://www.youtube.com';
  showChatPanel = false;
  showContactsPanel = false;
  activeReminder: { title: string; message: string; time: string } | null = null;
  reminderPosition: { x: number; y: number } | null = null;
  private reminderDragOffset: { x: number; y: number } | null = null;
  private currentMusicIndex = -1;
  profile!: SeniorProfile;
  sessionLoading = true;
  sessionLoadError = false;
  authSubmitting = false;
  authMode: AuthMode = 'login';
  private readonly registrationPaused = true;
  authMessage = '';
  googleClientIdConfigured = false;
  readonly showGoogleLogin = false;
  private googleButtonRendered = false;
  authForm: AuthForm = {
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  };
  accountPasswordStep: 'verify' | 'change' | 'done' = 'verify';
  accountPasswordSubmitting = false;
  accountPasswordError = '';
  accountPassword = { current: '', next: '', confirmation: '' };

  constructor(
    private readonly sanitizer: DomSanitizer,
    private readonly zone: NgZone,
    private readonly api: ApiService,
    private readonly auth: AuthService,
    private readonly profileService: ProfileService,
    private readonly musicService: MusicService,
  ) {
    this.profile = this.profileService.createEmpty();
    this.auth.loadStored();
    void this.restoreSession().finally(() => this.zone.run(() => { this.sessionLoading = false; }));
  }

  ngAfterViewInit(): void {
    void this.renderGoogleButton();
    this.startReminderClock();
  }

  get isAuthenticated(): boolean {
    return this.auth.isAuthenticated;
  }

  get authUser(): AuthUser | null {
    return this.auth.user;
  }

  get authToken(): string {
    return this.auth.token;
  }

  get maxProfiles(): number {
    return this.profileService.maxProfiles;
  }

  public get showDuplicateEmailRecovery(): boolean {
    const normalizedMessage = this.authMessage
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    return this.authMode === 'registro' && normalizedMessage.includes('correo ya esta registrado');
  }

  setAuthMode(mode: AuthMode): void {
    if (mode === 'registro' && this.registrationPaused) {
      this.authMessage = 'Por el momento no se permiten nuevos registros.';
      return;
    }

    this.authMode = mode;
    this.authMessage = '';
    this.authForm.password = '';
    this.authForm.confirmPassword = '';
  }

  public switchToLoginWithCurrentEmail(): void {
    const email = this.authForm.email;
    this.setAuthMode('login');
    this.authForm.email = email;
    this.authMessage = 'Ingresa tu contraseña para continuar con ese correo.';
  }

  submitAuth(): void {
    if (this.authSubmitting) return;
    if (this.authMode === 'login') {
      void this.loginWithEmail();
      return;
    }

    void this.registerWithEmail();
  }

  resetAccountPassword(): void {
    this.accountPasswordStep = 'verify';
    this.accountPasswordError = '';
    this.accountPassword = { current: '', next: '', confirmation: '' };
  }

  async submitAccountPassword(dialog: HTMLDialogElement): Promise<void> {
    if (this.accountPasswordSubmitting || this.accountPasswordStep === 'done') return;

    const { current, next, confirmation } = this.accountPassword;
    if (this.accountPasswordStep === 'change' && next !== confirmation) {
      this.accountPasswordError = 'Las contraseñas nuevas no coinciden.';
      return;
    }

    this.accountPasswordSubmitting = true;
    this.accountPasswordError = '';
    try {
      if (this.accountPasswordStep === 'verify') {
        await this.auth.verifyCurrentPassword(current);
        this.accountPasswordStep = 'change';
      } else {
        await this.auth.changePassword(current, next);
        this.accountPassword = { current: '', next: '', confirmation: '' };
        this.accountPasswordStep = 'done';
      }
      window.requestAnimationFrame(() => dialog.querySelector<HTMLElement>('[data-account-focus]')?.focus());
    } catch (error) {
      this.accountPasswordError = this.api.errorMessage(error, 'No se pudo completar la solicitud.');
    } finally {
      this.accountPasswordSubmitting = false;
    }
  }

  async signInWithGoogle(): Promise<void> {
    const clientId = this.googleClientId;
    if (!clientId) {
      this.authMessage = 'Configura el Client ID de Google para activar esta opcion.';
      return;
    }

    try {
      await this.loadGoogleIdentityScript();
      await this.renderGoogleButton();
    } catch (error) {
      this.authMessage = this.api.errorMessage(error, 'No se pudo cargar Google Login.');
    }
  }

  logout(): void {
    this.deactivateAssistantVoice();
    this.closeMusicPanel();
    this.resumeVoiceAfterPanel = false;
    this.auth.logout();
    this.sessionLoadError = false;
    this.profileSelectionOpen = false;
    this.authMessage = '';
    this.authForm.password = '';
    this.authForm.confirmPassword = '';
  }

  requestLogoutAccess(): void {
    this.suspendAssistantVoice();
    this.settingsUnlockTarget = 'logout';
    this.settingsPassword = '';
    this.settingsUnlockMessage = '';
    this.settingsUnlockOpen = true;
  }

  setView(view: 'registro' | 'asistente'): void {
    this.selectedView = view;
  }

  requestSettingsAccess(): void {
    this.suspendAssistantVoice();
    this.settingsUnlockTarget = 'settings';
    this.settingsPassword = '';
    this.settingsUnlockMessage = '';
    this.settingsUnlockOpen = true;
  }

  /** Abre el gestor "Ficha de adulto mayor" (lista con editar/eliminar/nuevo). */
  requestManagerAccess(): void {
    this.suspendAssistantVoice();
    this.settingsUnlockTarget = 'manager';
    this.settingsPassword = '';
    this.settingsUnlockMessage = '';
    this.settingsUnlockOpen = true;
  }

  cancelSettingsAccess(resumeVoice = true): void {
    this.settingsPassword = '';
    this.settingsUnlockMessage = '';
    this.settingsUnlockOpen = false;
    this.pendingProfileSwitchId = null;
    if (resumeVoice) this.resumeAssistantVoice();
  }

  async unlockSettings(): Promise<void> {
    const email = this.authUser?.email || '';
    const password = this.settingsPassword;

    if (!email || !password) {
      this.settingsUnlockMessage = 'Ingresa la contraseña del apoderado.';
      return;
    }

    try {
      await this.api.postJson('/api/auth/login', { email, password });
      const target = this.settingsUnlockTarget;
      const profileId = this.pendingProfileSwitchId;
      this.cancelSettingsAccess(false);
      if (target === 'logout') {
        this.logout();
      } else if (target === 'profile') {
        if (profileId !== null) {
          await this.switchProfile(profileId);
          this.profileSelectionOpen = false;
          this.selectedView = 'asistente';
          this.resumeAssistantVoice();
        }
      } else if (target === 'manager') {
        this.openManager();
      } else {
        this.openSettings();
      }
    } catch (error) {
      this.settingsUnlockMessage = this.api.errorMessage(error, 'Contraseña incorrecta.');
    }
  }

  /** Abre la ficha de configuracion del adulto mayor activo. */
  openSettings(fromManager = false): void {
    this.suspendAssistantVoice();
    this.currentProfileStep = 0;
    this.profileSaved = false;
    this.profileSaveError = '';
    this.settingsFromManager = fromManager;
    this.managerOpen = false;
    this.settingsOpen = true;
    this.selectedView = 'registro';
  }

  /** Abre Perfiles con sus tarjetas tipo Netflix, después de validar al apoderado. */
  openManager(): void {
    this.suspendAssistantVoice();
    this.settingsOpen = false;
    this.profileManagerError = '';
    this.managerOpen = false;
    this.profileSelectionOpen = true;
    this.selectedView = 'registro';
  }

  closeManager(): void {
    this.profileManagerError = '';
    this.managerOpen = false;
    this.selectedView = 'asistente';
    this.resumeAssistantVoice();
  }

  startPersonalization(): void {
    this.suspendAssistantVoice();
    this.currentProfileStep = 0;
    this.profileSaved = false;
    this.profileSaveError = '';
    this.settingsOpen = true;
    this.selectedView = 'registro';
  }

  closeSettings(): void {
    this.settingsOpen = false;
    if (this.settingsFromManager) {
      this.settingsFromManager = false;
      this.openManager();
    } else {
      this.selectedView = 'asistente';
      this.resumeAssistantVoice();
    }
  }

  goToProfileStep(index: number): void {
    this.currentProfileStep = Math.min(Math.max(index, 0), this.profileSteps.length - 1);
  }

  nextProfileStep(): void {
    this.goToProfileStep(this.currentProfileStep + 1);
  }

  previousProfileStep(): void {
    this.goToProfileStep(this.currentProfileStep - 1);
  }

  get isFirstProfileStep(): boolean {
    return this.currentProfileStep === 0;
  }

  get isLastProfileStep(): boolean {
    return this.currentProfileStep === this.profileSteps.length - 1;
  }

  addMedication(): void {
    this.profile.medications.push({ name: '', schedule: '', colorOrShape: '' });
    this.profileSaved = false;
  }

  removeMedication(index: number): void {
    if (this.profile.medications.length <= 1) {
      this.profile.medications[0] = { name: '', schedule: '', colorOrShape: '' };
      return;
    }

    this.profile.medications.splice(index, 1);
    this.profileSaved = false;
  }

  addEmergencyContact(): void {
    this.profile.emergencyContacts.push({ name: '', relationship: '', phone: '' });
    this.profileSaved = false;
  }

  removeEmergencyContact(index: number): void {
    if (this.profile.emergencyContacts.length <= 2) {
      this.profile.emergencyContacts[index] = { name: '', relationship: '', phone: '' };
      return;
    }

    this.profile.emergencyContacts.splice(index, 1);
    this.profileSaved = false;
  }

  async saveProfile(): Promise<void> {
    if (this.profileSaving) {
      return;
    }

    this.profileSaving = true;
    this.profileSaved = false;
    this.profileSaveError = '';
    this.profileService.saveLocally(this.profile);

    if (!this.authToken) {
      this.profileSaved = true;
      this.profileSaving = false;
      this.openAssistantAfterProfileSave();
      return;
    }

    try {
      if (this.profile.id) {
        // Perfil existente: actualiza su ficha.
        const response = await this.profileService.update(this.profile.id, this.profile);
        this.applyLoadedProfile(response.profile);
      } else {
        // Perfil nuevo: lo crea y adopta el id devuelto.
        const response = await this.profileService.create(this.profile);
        this.applyLoadedProfile(response.profile);
        this.setActiveProfileId(response.profile.id ?? null);
      }
      await this.loadProfilesList();
      this.profileSaved = true;
      this.openAssistantAfterProfileSave();
    } catch (error) {
      console.error('No se pudo guardar el perfil en backend', error);
      if (this.api.isUnauthorized(error)) {
        this.profileSaveError = 'El servidor rechazó la sesión. La ficha sigue en pantalla; vuelve a iniciar sesión para guardarla.';
        return;
      }
      this.profileSaveError = this.api.errorMessage(
        error,
        'No se pudieron guardar los datos. Intenta nuevamente.',
      );
    } finally {
      this.profileSaving = false;
    }
  }

  markProfileDirty(): void {
    if (this.profileSaving) return;
    this.profileSaved = false;
    this.profileSaveError = '';
  }

  private openAssistantAfterProfileSave(): void {
    this.settingsOpen = false;
    this.managerOpen = false;
    this.settingsFromManager = false;
    this.selectedView = 'asistente';
    this.resumeAssistantVoice();
  }

  resetProfile(): void {
    this.profile = this.profileService.createEmpty();
    this.profileService.ensureMinimumRows(this.profile);
    this.profileService.clearLocal();
    this.profileSaved = false;
  }

  get canAddProfile(): boolean {
    return this.profiles.length < this.maxProfiles;
  }

  /** Desde el gestor: crea un adulto mayor nuevo y abre su ficha. */
  startNewProfile(): void {
    if (!this.canAddProfile) {
      return;
    }
    this.newProfile();
    this.profileSelectionOpen = false;
    this.openSettings(true);
  }

  async selectProfile(id: number): Promise<void> {
    if (id === this.activeProfileId) {
      this.profileSelectionOpen = false;
      this.selectedView = 'asistente';
      this.resumeAssistantVoice();
      return;
    }

    // Esta pantalla solo se abre después de validar la contraseña al pulsar
    // Perfiles, por lo que no pedimos la misma contraseña una segunda vez.
    await this.switchProfile(id);
    this.profileSelectionOpen = false;
    this.selectedView = 'asistente';
    this.resumeAssistantVoice();
  }

  openProfileSelection(): void {
    this.suspendAssistantVoice();
    this.settingsOpen = false;
    this.managerOpen = false;
    this.profileSelectionOpen = true;
  }

  /** Desde el gestor: abre la ficha de configuracion del adulto seleccionado. */
  async editProfile(id: number): Promise<void> {
    await this.switchProfile(id);
    this.openSettings(true);
  }

  /** Prepara el formulario para registrar un adulto mayor nuevo. */
  newProfile(): void {
    if (!this.canAddProfile) {
      return;
    }
    this.setActiveProfileId(null);
    this.profile = this.profileService.createEmpty();
    this.profileService.ensureMinimumRows(this.profile);
    this.currentProfileStep = 0;
    this.profileSaved = false;
    this.profileService.clearLocal();
  }

  /** Cambia el perfil activo y carga su ficha e historial. */
  async switchProfile(id: number): Promise<void> {
    if (id === this.activeProfileId) {
      return;
    }
    this.setActiveProfileId(id);
    await this.loadActiveProfile();
    this.currentProfileStep = 0;
    this.profileSaved = true;
  }

  /** Cambia el perfil desde el panel Perfiles, previamente desbloqueado por el apoderado. */
  async useProfile(id: number): Promise<void> {
    if (id === this.activeProfileId || this.profileSwitchingId !== null) {
      return;
    }

    this.profileSwitchingId = id;
    this.profileManagerError = '';

    try {
      // Primero confirmamos que la ficha se puede cargar. Solo entonces
      // reemplazamos el perfil activo que quedó recordado en el navegador.
      const response = await this.profileService.get(id);
      if (!response.profile) {
        throw new Error('Perfil no encontrado');
      }

      this.setActiveProfileId(id);
      this.applyLoadedProfile(response.profile);
      this.currentProfileStep = 0;
      this.profileSaved = true;
      this.managerOpen = false;
      this.selectedView = 'asistente';
    } catch (error) {
      this.profileManagerError = this.api.errorMessage(
        error,
        'No se pudo cambiar el perfil. Intenta nuevamente.',
      );
    } finally {
      this.profileSwitchingId = null;
    }
  }

  requestDeleteProfile(id: number): void {
    this.deleteProfileId = id;
    this.deleteProfilePassword = '';
    this.deleteProfileError = '';
  }

  cancelDeleteProfile(): void {
    if (this.deletingProfile) return;
    this.deleteProfileId = null;
    this.deleteProfilePassword = '';
    this.deleteProfileError = '';
  }

  async confirmDeleteProfile(): Promise<void> {
    const id = this.deleteProfileId;
    if (!this.authToken || id === null || !this.deleteProfilePassword || this.deletingProfile) {
      return;
    }
    this.deletingProfile = true;
    this.deleteProfileError = '';
    try {
      await this.profileService.remove(id, this.deleteProfilePassword);
    } catch (error) {
      console.error('No se pudo eliminar el perfil', error);
      this.deleteProfileError = this.api.errorMessage(error, 'No se pudo eliminar la ficha.');
      this.deletingProfile = false;
      return;
    }
    this.deletingProfile = false;
    this.cancelDeleteProfile();
    if (this.activeProfileId === id) {
      this.setActiveProfileId(null);
    }
    await this.loadProfilesList();
    const next = this.profiles[0]?.id ?? null;
    if (next !== null) {
      this.setActiveProfileId(next);
      await this.loadActiveProfile();
    } else {
      this.newProfile();
    }
  }

  private setActiveProfileId(id: number | null): void {
    if (id !== this.activeProfileId) this.closeMusicPanel();
    this.activeProfileId = id;
    this.profileService.setStoredActiveId(id);
  }

  private applyLoadedProfile(profile: SeniorProfile): void {
    this.profile = {
      ...this.profileService.createEmpty(),
      ...profile,
    };
    this.profileService.ensureMinimumRows(this.profile);
    this.profileService.saveLocally(this.profile);
  }

  private async loadProfilesList(): Promise<void> {
    if (!this.authToken) {
      this.profiles = [];
      return;
    }
    try {
      const response = await this.profileService.list();
      this.profiles = response.profiles ?? [];
    } catch (error) {
      console.error('No se pudo cargar la lista de perfiles', error);
      throw error;
    }
  }

  private async loadActiveProfile(): Promise<void> {
    if (!this.authToken || this.activeProfileId === null) {
      return;
    }
    try {
      const response = await this.profileService.get(this.activeProfileId);
      if (response.profile) {
        this.applyLoadedProfile(response.profile);
      }
    } catch (error) {
      console.error('No se pudo cargar el perfil activo', error);
    }
  }

  private async loadProfile(): Promise<void> {
    if (this.authToken) {
      await this.loadProfilesList();

      if (this.profiles.length > 0) {
        const stored = this.profileService.getStoredActiveId();
        const exists = this.profiles.some((p) => p.id === stored);
        this.setActiveProfileId(exists ? stored : this.profiles[0].id);
        await this.loadActiveProfile();
        return;
      }

      // Cuenta autenticada sin perfiles todavia: formulario en blanco.
      this.setActiveProfileId(null);
      this.profile = this.profileService.createEmpty();
      this.profileService.ensureMinimumRows(this.profile);
      return;
    }

    // Modo no autenticado: un solo perfil en localStorage.
    const local = this.profileService.loadLocal();
    if (local) {
      this.profile = local;
    }
  }

  private async restoreSession(): Promise<void> {
    if (!this.authToken) {
      await this.loadProfile();
      return;
    }

    const token = this.authToken;
    try {
      const session = await this.auth.fetchCurrentUser();
      // Una respuesta tardía no debe reabrir una sesión cerrada por el usuario.
      if (this.authToken !== token) return;
      this.auth.setSession(session.user, token);
      await this.loadProfile();
      if (this.authToken === token) this.openRestoredSession();
    } catch (error) {
      if (this.authToken !== token) return;
      this.sessionLoadError = true;
      console.error('No se pudo restaurar la sesión', error);
      const cached = this.profileService.loadLocal();
      const storedId = this.profileService.getStoredActiveId();
      if (cached && storedId !== null && cached.id === storedId) {
        this.activeProfileId = storedId;
        this.profile = cached;
      }
      this.authMessage = this.api.isUnauthorized(error)
        ? 'El servidor rechazó la sesión. Inicia sesión nuevamente para acceder a tus datos.'
        : 'No se pudo conectar con el servidor. Tu sesión sigue guardada; intenta recargar cuando vuelva la conexión.';
    }
  }

  private get googleClientId(): string {
    if (typeof document === 'undefined') {
      return '';
    }

    return document.querySelector<HTMLMetaElement>('meta[name="google-client-id"]')?.content.trim() || '';
  }

  private async renderGoogleButton(): Promise<void> {
    const clientId = this.googleClientId;
    this.googleClientIdConfigured = Boolean(clientId);
    if (!clientId || this.googleButtonRendered || !this.googleButton?.nativeElement) {
      return;
    }

    await this.loadGoogleIdentityScript();
    const googleIdentity = window.google?.accounts?.id;
    if (!googleIdentity) {
      throw new Error('Google Identity Services no esta disponible');
    }

    googleIdentity.initialize({
      client_id: clientId,
      callback: (response) => void this.handleGoogleCredential(response),
    });
    googleIdentity.renderButton(this.googleButton.nativeElement, {
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      width: 320,
      text: 'continue_with',
    });
    this.googleButtonRendered = true;
  }

  private loadGoogleIdentityScript(): Promise<void> {
    if (typeof document === 'undefined') {
      return Promise.reject(new Error('Google Login solo esta disponible en navegador'));
    }
    if (window.google?.accounts?.id) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const existingScript = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
      if (existingScript) {
        existingScript.addEventListener('load', () => resolve(), { once: true });
        existingScript.addEventListener('error', () => reject(new Error('No se pudo cargar Google Login')), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('No se pudo cargar Google Login'));
      document.head.appendChild(script);
    });
  }

  private async handleGoogleCredential(response: GoogleCredentialResponse): Promise<void> {
    if (!response.credential) {
      this.authMessage = 'Google no devolvio una credencial valida.';
      return;
    }

    if (this.authSubmitting) return;
    this.authSubmitting = true;
    this.authMessage = '';
    try {
      await this.auth.loginWithGoogle(response.credential);
      this.zone.run(() => { this.sessionLoading = true; });
      await this.finishLogin();
    } catch (error) {
      this.sessionLoadError = this.isAuthenticated;
      this.authMessage = this.api.errorMessage(error, 'No se pudo iniciar sesion con Google.');
    } finally {
      this.zone.run(() => { this.sessionLoading = false; this.authSubmitting = false; });
    }
  }

  private async loginWithEmail(): Promise<void> {
    const email = this.authForm.email.trim().toLowerCase();
    const password = this.authForm.password;

    if (!email || !password) {
      this.authMessage = 'Ingresa correo y contraseña.';
      return;
    }

    this.authSubmitting = true;
    this.authMessage = '';
    try {
      await this.auth.login(email, password);
      this.zone.run(() => { this.sessionLoading = true; });
      await this.finishLogin();
    } catch (error) {
      this.sessionLoadError = this.isAuthenticated;
      this.authMessage = this.api.errorMessage(error, 'Correo o contraseña incorrectos.');
    } finally {
      this.zone.run(() => { this.sessionLoading = false; this.authSubmitting = false; });
    }
  }

  private async finishLogin(): Promise<void> {
    const pending = this.pendingProfileAfterReauth;
    const currentEmail = this.authUser?.email.toLowerCase() ?? '';

    if (pending && pending.email === currentEmail) {
      try {
        const response = pending.profileId !== null
          ? await this.profileService.update(pending.profileId, pending.profile)
          : await this.profileService.create(pending.profile);
        this.pendingProfileAfterReauth = null;
        this.applyLoadedProfile(response.profile);
        this.setActiveProfileId(response.profile.id ?? pending.profileId);
        await this.loadProfilesList();
        this.profileSaved = true;
        this.openAssistantAfterProfileSave();
        this.authMessage = 'La ficha pendiente se guardó correctamente.';
        return;
      } catch (error) {
        console.error('No se pudo guardar la ficha pendiente despues de iniciar sesion', error);
        this.authMessage = this.api.errorMessage(error, 'No se pudo guardar la ficha pendiente.');
        return;
      }
    }

    await this.loadProfile();
    this.openAuthenticatedHome();
    if (pending) {
      this.authMessage = 'El borrador pertenece a otra cuenta y no se modificó.';
    }
  }

  /** Muestra el selector después de un inicio de sesión manual. */
  private openAuthenticatedHome(): void {
    this.deactivateAssistantVoice();
    this.profileSelectionOpen = this.profiles.length > 0;
    this.managerOpen = false;
    this.settingsOpen = false;
    this.selectedView = 'registro';
    if (!this.profiles.length) this.openSettings();
  }

  private openRestoredSession(): void {
    this.openAuthenticatedHome();
  }

  async retrySession(): Promise<void> {
    this.sessionLoading = true;
    this.sessionLoadError = false;
    try {
      await this.restoreSession();
    } finally {
      this.zone.run(() => { this.sessionLoading = false; });
    }
  }

  private async registerWithEmail(): Promise<void> {
    const name = this.authForm.name.trim();
    const email = this.authForm.email.trim().toLowerCase();
    const password = this.authForm.password;

    if (!name || !email || !password) {
      this.authMessage = 'Completa nombre, correo y contraseña.';
      return;
    }

    if (password.length < 6) {
      this.authMessage = 'La contraseña debe tener al menos 6 caracteres.';
      return;
    }

    if (password !== this.authForm.confirmPassword) {
      this.authMessage = 'Las contraseñas no coinciden.';
      return;
    }

    this.authSubmitting = true;
    this.authMessage = '';
    try {
      await this.auth.register(name, email, password);
      this.zone.run(() => { this.sessionLoading = true; });
      await this.loadProfile();
      this.openAuthenticatedHome();
      this.authMessage = 'Cuenta creada. Ahora crea el perfil del adulto mayor.';
    } catch (error) {
      this.sessionLoadError = this.isAuthenticated;
      this.authMessage = this.api.errorMessage(error, 'No se pudo crear el registro.');
    } finally {
      this.zone.run(() => { this.sessionLoading = false; this.authSubmitting = false; });
    }
  }

  replayLastReply(): void {
    if (!this.reply || this.isSpeaking || this.isThinking) {
      return;
    }
    this.speak(this.reply);
  }

  setPanel(panel: 'transcript' | 'music'): void {
    this.selectedPanel = panel;
  }

  async searchMusic(query?: string, voiceTriggered = false, recommend = false): Promise<void> {
    const q = (query ?? this.musicQuery).trim();
    if (!q) {
      this.musicResults = [];
      return;
    }

    this.awaitingMusicQuery = false;
    this.musicRecommendation = null;
    this.musicQuery = q;
    this.musicLoading = true;
    this.musicError = '';
    this.musicResults = [];
    this.selectedPanel = 'music';
    // Abrimos el panel de una vez para que también se vean los mensajes de error.
    this.showMusicPanel = true;

    const searchId = ++this.musicSearchId;
    const voiceGeneration = this.voiceGeneration;
    try {
      const results = await this.musicService.search(q, recommend);
      if (searchId !== this.musicSearchId || (voiceTriggered && voiceGeneration !== this.voiceGeneration)) return;
      if (recommend) {
        this.musicRecommendation = results[0] ?? null;
        if (this.musicRecommendation) {
          this.reply = `Te propongo «${this.musicRecommendation.title}». ¿Quieres escucharla?`;
        } else {
          this.reply = 'No encontré una canción para recomendar con esos gustos.';
        }
        this.speak(this.reply);
        return;
      }
      this.musicResults = results;
      if (this.musicResults.length === 0) {
        const message = 'No se encontraron resultados para esa búsqueda.';
        if (voiceTriggered) {
          this.reply = message;
          this.speak(this.reply);
        } else {
          this.musicError = message;
        }
      } else if (voiceTriggered) {
        const song = this.musicResults[0];
        this.reply = `Encontré «${song.title}». La reproduciré ahora.`;
        const attempt = ++this.playbackAttempt;
        const startPlayback = () => {
          window.clearTimeout(fallback);
          if (searchId === this.musicSearchId && voiceGeneration === this.voiceGeneration &&
              attempt === this.playbackAttempt) {
            this.playSongAt(0);
          }
        };
        const fallback = window.setTimeout(startPlayback, 6000);
        this.speak('Encontré música. Voy a reproducirla.', startPlayback);
      }
    } catch (error) {
      if (searchId === this.musicSearchId && (!voiceTriggered || voiceGeneration === this.voiceGeneration)) {
        if (voiceTriggered) {
          this.reply = 'No pude buscar una canción en YouTube.';
          this.speak(this.reply);
        } else {
          this.musicError = this.api.errorMessage(error, 'Error al conectar con YouTube. Verifica tu conexión.');
        }
      }
    } finally {
      if (searchId === this.musicSearchId) this.musicLoading = false;
    }
  }

  confirmMusicRecommendation(accepted: boolean): void {
    const song = this.musicRecommendation;
    this.musicRecommendation = null;
    if (!song) return;

    if (accepted) {
      this.musicResults = [song];
      this.playSongAt(0);
    } else {
      this.reply = 'De acuerdo.';
      this.speak(this.reply);
    }
  }

  playMusic(videoId: string): void {
    if (this.currentVideoId === videoId) {
      this.resumeMusic();
      this.keepListeningAfterControl();
      return;
    }

    const startingMusic = !this.currentVideoId;
    const interruptingSpeech = this.isSpeaking;
    const index = this.musicResults.findIndex(song => song.videoId === videoId);
    this.currentMusicIndex = index;
    this.showMusicPanel = true;
    this.selectedPanel = 'music';
    if (window.speechSynthesis) {
      speechSynthesis.cancel();
    }
    this.isSpeaking = false;
    this.isThinking = false;
    this.stopSpeechMouthMotion();
    this.clearInterruptionDetection();
    this.resetMusicProgress();
    this.musicTrackTitle = this.musicResults[index]?.title ?? '';
    this.musicPlaybackStatus = 'Cargando música…';
    this.musicPlaybackError = '';
    this.currentVideoId = videoId;
    window.setTimeout(() => {
      const list = this.musicResultsList?.nativeElement;
      const panel = list?.parentElement;
      const row = list?.querySelector('.music-result-item.playing');
      if (!panel || !row || this.currentVideoId !== videoId) return;
      const bounds = panel.getBoundingClientRect();
      const active = row.getBoundingClientRect();
      if (active.top < bounds.top) panel.scrollTop += active.top - bounds.top;
      else if (active.bottom > bounds.bottom) panel.scrollTop += active.bottom - bounds.bottom;
    });
    this.musicPaused = false;
    this.status = 'reproduciendo música';
    // El video arranca en silencio; subimos al volumen cómodo cuando cargue.
    // (onMusicFrameLoad también lo hace; este timer es un respaldo.)
    window.setTimeout(() => this.applyVolume(), 1200);
    if (startingMusic) this.conversationEnabled = true;
    if (interruptingSpeech || (startingMusic && this.supportsMusicMicrophone())) this.stopRecognition(false);
    this.keepListeningAfterControl();
  }

  /** Reproduce una canción nueva o alterna pausa/reanudación si ya está activa. */
  toggleSongPlayback(videoId: string, event?: Event): void {
    event?.stopPropagation();

    if (this.currentVideoId !== videoId) {
      this.playMusic(videoId);
      return;
    }

    this.togglePlayPause();
  }

  private reactivateMicAfterMusic(): void {
    if (this.musicMicrophone || this.musicMicrophoneRequest) this.stopRecognition(false);
    this.releaseMusicMicrophone();
    // Al terminar la música devolvemos el micrófono a la conversación normal.
    if (!this.conversationEnabled) {
      this.status = 'microfono apagado';
      return;
    }
    this.listenIgnoreUntil = Date.now() + 300;
    this.status = 'escuchando';
    this.scheduleRecognitionRestart(300);
  }

  playSongAt(index: number): void {
    const song = this.musicResults[index];
    if (!song) {
      this.reply = 'No encontré una canción para reproducir.';
      this.speak(this.reply);
      return;
    }

    this.reply = `Preparando «${song.title}».`;
    this.playMusic(song.videoId);
  }

  playNextSong(): void {
    if (this.musicResults.length === 0) {
      this.reply = 'Primero dime qué música quieres escuchar.';
      this.speak(this.reply);
      return;
    }

    const nextIndex = this.currentMusicIndex >= 0
      ? (this.currentMusicIndex + 1) % this.musicResults.length
      : 0;
    if (this.musicResults.length === 1 && this.musicResults[nextIndex].videoId === this.currentVideoId) {
      this.reply = 'Ya estás en la única canción de la lista.';
      this.keepListeningAfterControl();
      return;
    }
    this.playSongAt(nextIndex);
  }

  stopMusic(): void {
    this.musicPlaybackError = '';
    this.resetMusicProgress();
    this.currentVideoId = '';
    this.currentMusicIndex = -1;
    this.musicPaused = false;
    this.reactivateMicAfterMusic();
  }

  // Envía una orden al reproductor de YouTube incrustado (necesita enablejsapi=1).
  private sendPlayerCommand(func: string, args: unknown[] = []): void {
    const win = this.musicFrame?.nativeElement?.contentWindow;
    if (!win) return;
    win.postMessage(JSON.stringify({ event: 'command', func, args }), this.youtubePlayerOrigin);
  }

  // Aplica el volumen elegido y quita el silencio inicial. El reproductor
  // arranca muteado (mute=1) y tarda en cargar, así que reintentamos varias
  // veces hasta que el player responde.
  private applyVolume(): void {
    let intentos = 0;
    const enviar = () => {
      this.sendPlayerCommand('setVolume', [this.musicVolume]);
      if (this.musicVolume === 0) {
        this.sendPlayerCommand('mute');
      } else {
        this.sendPlayerCommand('unMute');
      }
      if (++intentos < 5) {
        window.setTimeout(enviar, 600);
      }
    };
    enviar();
  }

  // El <iframe> terminó de cargar el reproductor: momento ideal para subir el
  // volumen desde el silencio inicial.
  onMusicFrameLoad(): void {
    this.musicFrameReady = true;
    this.applyVolume();
    const session = ++this.musicProgressSession;
    const subscribe = (attempts: number) => {
      if (session !== this.musicProgressSession || !this.currentVideoId) return;
      this.musicFrame?.nativeElement.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: session }),
        this.youtubePlayerOrigin,
      );
      this.sendPlayerCommand('addEventListener', ['onError']);
      if (attempts > 1 && !this.musicDuration && !this.musicIsLive) {
        window.setTimeout(() => subscribe(attempts - 1), 400);
      }
    };
    subscribe(10);
    window.setTimeout(() => {
      if (session === this.musicProgressSession && this.musicPlaybackStatus === 'Cargando música…') {
        this.tryNextPlayableSong();
      }
    }, 15000);
  }

  @HostListener('window:message', ['$event'])
  onMusicPlayerMessage(event: MessageEvent): void {
    if (!this.currentVideoId || !this.musicFrameReady || event.origin !== this.youtubePlayerOrigin ||
        event.source !== this.musicFrame?.nativeElement.contentWindow || typeof event.data !== 'string') return;

    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message?.event === 'onError' && [2, 5, 100, 101, 150, 153].includes(message.info)) {
      this.tryNextPlayableSong();
      return;
    }
    if (!message || !['infoDelivery', 'initialDelivery'].includes(message.event) || !message.info) return;

    const { videoData, currentTime, duration, playerState } = message.info;
    if (videoData?.video_id) this.musicProgressVideoId = videoData.video_id;
    if (this.musicProgressVideoId !== this.currentVideoId) return;

    if (typeof videoData?.isLive === 'boolean') this.musicIsLive = videoData.isLive;
    if (Number.isFinite(currentTime) && currentTime >= 0) this.musicElapsed = currentTime;
    if (Number.isFinite(duration) && duration > 0) this.musicDuration = duration;
    if (this.pendingMusicPaused !== null) {
      const paused = this.pendingMusicPaused;
      this.pendingMusicPaused = null;
      this.setMusicPaused(paused);
      return;
    }
    if (playerState === 1 || (currentTime > 0 && this.musicPlaybackStatus === 'Cargando música…')) {
      this.musicPlaybackStatus = 'Reproduciendo música';
      this.musicPaused = false;
      if (this.reply === `Preparando «${this.musicTrackTitle}».`) {
        this.reply = `Reproduciendo: ${this.musicTrackTitle}.`;
      }
    } else if (playerState === 2) {
      this.musicPlaybackStatus = 'En pausa';
      this.musicPaused = true;
    } else if (playerState === 0) {
      this.musicPlaybackStatus = 'Reproducción terminada';
    }
  }

  private tryNextPlayableSong(): void {
    if (!this.currentVideoId) return;
    const next = this.musicResults[this.currentMusicIndex + 1];
    if (this.currentMusicIndex >= 0 && next) {
      this.playSongAt(this.currentMusicIndex + 1);
      return;
    }
    this.stopMusic();
    this.musicPlaybackError = 'YouTube no pudo reproducir esta pista aquí. Elige otra canción.';
    if (this.showChatPanel) this.reply = this.musicPlaybackError;
  }

  private resetMusicProgress(): void {
    this.musicIntentController?.abort();
    this.playbackAttempt++;
    this.musicFrameReady = false;
    this.pendingMusicPaused = null;
    this.musicProgressSession++;
    this.musicProgressVideoId = '';
    this.musicElapsed = 0;
    this.musicDuration = 0;
    this.musicSeekPreview = null;
    this.musicIsLive = false;
    this.musicPlaybackStatus = '';
  }

  seekMusic(seconds: number): void {
    this.musicSeekPreview = null;
    if (!this.musicDuration || this.musicIsLive || !Number.isFinite(seconds)) return;
    this.musicElapsed = Math.min(this.musicDuration, Math.max(0, seconds));
    this.sendPlayerCommand('seekTo', [this.musicElapsed, true]);
  }

  formatMusicTime(seconds: number): string {
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const rest = String(total % 60).padStart(2, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
  }

  get musicProgressPercent(): number {
    if (!this.musicDuration) return 0;
    return Math.min(100, Math.round((this.musicSeekPreview ?? this.musicElapsed) * 100 / this.musicDuration));
  }

  get activeMusicResultVisible(): boolean {
    return !this.musicLoading && this.musicResults.some(song => song.videoId === this.currentVideoId);
  }

  volumeUp(): void {
    this.musicVolume = Math.min(100, this.musicVolume + 20);
    this.applyVolume();
  }

  volumeDown(): void {
    this.musicVolume = Math.max(0, this.musicVolume - 20);
    this.applyVolume();
  }

  muteMusic(): void {
    this.musicVolume = 0;
    this.sendPlayerCommand('mute');
  }

  pauseMusic(): void {
    this.setMusicPaused(true);
  }

  resumeMusic(): void {
    this.setMusicPaused(false);
  }

  private setMusicPaused(paused: boolean): void {
    if (!this.currentVideoId) return;
    this.musicPaused = paused;
    if (paused) this.musicPlaybackStatus = 'En pausa';
    if (this.musicFrameReady) this.sendPlayerCommand(paused ? 'pauseVideo' : 'playVideo');
    if (!this.musicFrameReady || this.musicProgressVideoId !== this.currentVideoId) {
      this.pendingMusicPaused = paused;
      if (!paused) this.musicPlaybackStatus = 'Cargando música…';
    }
  }

  togglePlayPause(): void {
    if (this.musicPaused) {
      this.resumeMusic();
    } else {
      this.pauseMusic();
    }
  }

  openMusicPanel(): void {
    this.showMusicPanel = true;
    this.selectedPanel = 'music';
    if (this.musicResults.length === 0) {
      this.recommendMusic();
    }
  }

  closeMusicPanel(): void {
    this.resetMusicProgress();
    this.musicPlaybackError = '';
    this.awaitingMusicQuery = false;
    this.musicRecommendation = null;
    this.musicSearchId++;
    this.musicLoading = false;
    this.showMusicPanel = false;
    this.currentVideoId = '';
    this.musicPaused = false;
    this.musicResults = [];
    this.musicQuery = '';
    this.musicError = '';
    this.currentMusicIndex = -1;
    this.reactivateMicAfterMusic();
  }

  openChatPanel(): void {
    this.showChatPanel = true;
    this.selectedPanel = 'transcript';
  }

  closeChatPanel(): void {
    this.showChatPanel = false;
  }

  get knownContacts(): EmergencyContact[] {
    return this.profile.emergencyContacts.filter((contact) =>
      Boolean(contact.name?.trim() || contact.phone?.trim()),
    );
  }

  closeContactsPanel(): void {
    this.showContactsPanel = false;
  }

  dismissReminder(): void {
    if (this.reminderAudio) {
      void this.reminderAudio.close();
      this.reminderAudio = null;
    }
    if (this.reminderRepeatTimer !== null) {
      window.clearInterval(this.reminderRepeatTimer);
      this.reminderRepeatTimer = null;
    }
    if (this.reminderSpeaking && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      this.reminderSpeaking = false;
    }
    this.activeReminder = null;
    this.reminderPosition = null;
    this.reminderDragOffset = null;
    const next = this.pendingReminders.shift();
    if (next) this.showReminder(next);
  }

  startReminderDrag(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, a')) return;
    const element = event.currentTarget as HTMLElement;
    const rect = element.getBoundingClientRect();
    this.reminderPosition = { x: rect.left, y: rect.top };
    this.reminderDragOffset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    element.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  moveReminder(event: PointerEvent): void {
    if (!this.reminderDragOffset) return;
    const element = event.currentTarget as HTMLElement;
    const maxX = Math.max(8, window.innerWidth - element.offsetWidth - 8);
    const maxY = Math.max(8, window.innerHeight - element.offsetHeight - 8);
    this.reminderPosition = {
      x: Math.min(maxX, Math.max(8, event.clientX - this.reminderDragOffset.x)),
      y: Math.min(maxY, Math.max(8, event.clientY - this.reminderDragOffset.y)),
    };
  }

  endReminderDrag(event: PointerEvent): void {
    this.reminderDragOffset = null;
    const element = event.currentTarget as HTMLElement;
    if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
  }

  recommendMusic(): void {
    const query = this.preferredMusicQuery();
    this.showMusicPanel = true;
    this.selectedPanel = 'music';
    if (query) {
      void this.searchMusic(query);
    } else {
      this.musicQuery = '';
      this.musicError = '';
    }
  }

  private preferredMusicQuery(): string {
    const saved = this.profile.musicPreference?.trim();
    if (saved) return saved;

    // Algunas fichas anteriores registraban música en los gustos generales.
    return [this.profile.favoriteTheme, this.profile.happinessTriggers]
      .flatMap(value => (value ?? '').split(/[,;\n]/))
      .map(value => value.trim())
      .find(value => /\b(?:musica|canciones|cancion)\s+\S/.test(this.normalizeCommandText(value))) ?? '';
  }

  // Guardamos la URL ya saneada y solo la recreamos cuando cambia el video.
  // Si devolviéramos un objeto nuevo en cada ciclo de detección de cambios,
  // Angular recargaría el <iframe> y la canción se reiniciaría a cada rato.
  private cachedVideoId = '';
  private cachedVideoUrl: SafeResourceUrl | null = null;

  get currentVideoUrl(): SafeResourceUrl | null {
    if (!this.currentVideoId) {
      this.cachedVideoId = '';
      this.cachedVideoUrl = null;
      return null;
    }
    if (this.currentVideoId !== this.cachedVideoId) {
      this.cachedVideoId = this.currentVideoId;
      // Arranca en silencio (mute=1) para no reventar los oídos; en cuanto el
      // reproductor está listo subimos suave al volumen elegido (ver applyVolume).
      this.cachedVideoUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `${this.youtubePlayerOrigin}/embed/${this.currentVideoId}?autoplay=1&enablejsapi=1&playsinline=1&mute=1&origin=${encodeURIComponent(window.location.origin)}`
      );
    }
    return this.cachedVideoUrl;
  }

  get currentVideoWatchUrl(): string {
    return this.currentVideoId ? `https://www.youtube.com/watch?v=${this.currentVideoId}` : '#';
  }

  private detectMusicQuery(text: string): string | null {
    const command = this.detectMusicCommand(text);
    return command?.type === 'search' ? command.query : null;
  }

  private normalizeCommandText(text: string): string {
    return text.toLowerCase()
      .replace(/[áàäâã]/g, 'a').replace(/[éèëê]/g, 'e')
      .replace(/[íìïî]/g, 'i').replace(/[óòöôõ]/g, 'o')
      .replace(/[úùüû]/g, 'u').replace(/ñ/g, 'n');
  }

  private detectChatCommand(text: string): 'open' | 'close' | null {
    const t = this.normalizeCommandText(text);
    const target = /\b(conversacion|transcripcion|chat|mensajes|dialogo)\b/;

    if (/\b(cierra|cerrar|quita|quitar|oculta|ocultar|esconde|guarda)\b/.test(t) && target.test(t)) {
      return 'close';
    }

    if (/\b(abre|abrir|muestra|muestrame|ensena|ensename|ver)\b/.test(t) && target.test(t)) {
      return 'open';
    }

    return null;
  }

  private detectContactsCommand(text: string): 'open' | 'close' | null {
    const t = this.normalizeCommandText(text);
    const target = /\b(contacto|contactos|persona|personas|conocido|conocidos|telefono|telefonos|numero|numeros)\b/;
    const intent = /\b(contactar|contactarme|comunicar|comunicarme|llamar|llama|hablar)\b/;

    if (/\b(cierra|cerrar|cierralo|cierrala|quita|quitar|oculta|ocultar|esconde)\b/.test(t) &&
        (target.test(t) || (this.showContactsPanel && /\b(ventana|panel|lista|la|eso)\b/.test(t)))) {
      return 'close';
    }
    if ((/\b(abre|abrir|muestra|muestrame|ensena|ensename|ver)\b/.test(t) && target.test(t)) || intent.test(t)) {
      return 'open';
    }
    return null;
  }

  private isDismissReminderCommand(text: string): boolean {
    if (!this.activeReminder) return false;
    const t = this.normalizeCommandText(text).replace(/[^a-z0-9\s]/g, ' ');
    return /\b(apaga|apagar|apagate|apagalo|apagala|deten|detente|detener|parar|para|parate|paralo|parala|silencia|silenciar|callate|basta|cierra|cierralo|cierrala|quita|quitalo|quitala)\b/.test(t);
  }

  private isCloseAnyWindowCommand(text: string): boolean {
    const t = this.normalizeCommandText(text);
    const close = /\b(cierra|cerrar|cierralo|cierrala|quita|quitar|oculta|ocultar|apaga|apagar|deten|detener)\b/.test(t);
    const genericWindow = /\b(ventana|ventanas|aviso|alarma|recordatorio|panel|todo)\b/.test(t);
    return close && genericWindow && Boolean(
      this.activeReminder || this.showContactsPanel || this.showChatPanel || this.showMusicPanel,
    );
  }

  private closeEveryOpenWindow(): void {
    this.dismissReminder();
    this.showContactsPanel = false;
    this.showChatPanel = false;
    if (this.showMusicPanel) {
      this.closeMusicPanel();
    }
  }

  // Números hablados a dígito: "tres" -> 3, "tercera" -> 3, "5" -> 5.
  private readonly numberWords: Record<string, number> = {
    uno: 1, una: 1, primer: 1, primero: 1, primera: 1,
    dos: 2, segundo: 2, segunda: 2,
    tres: 3, tercer: 3, tercero: 3, tercera: 3,
    cuatro: 4, cuarto: 4, cuarta: 4,
    cinco: 5, quinto: 5, quinta: 5,
    seis: 6, sexto: 6, sexta: 6,
    siete: 7, septimo: 7, septima: 7, setimo: 7, setima: 7,
    ocho: 8, octavo: 8, octava: 8,
    nueve: 9, noveno: 9, novena: 9,
    diez: 10, decimo: 10, decima: 10,
    once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
    dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  };

  private wordOrDigitToNumber(token: string): number | null {
    if (/^\d+$/.test(token)) {
      const n = parseInt(token, 10);
      return n >= 1 && n <= 50 ? n : null;
    }
    return this.numberWords[token] ?? null;
  }

  // Devuelve el número de canción (1..N) si el texto pide reproducir por posición.
  // Es conservador: evita confundir búsquedas con números ("pon 3 metros sobre
  // el cielo") con la selección de un elemento de la lista.
  private detectSongNumber(t: string): number | null {
    // A) "numero 3", "el numero tres".
    const explicit = t.match(/\bnumero\s+([a-z]+|\d{1,2})\b/);
    if (explicit) {
      const n = this.wordOrDigitToNumber(explicit[1]);
      if (n !== null) return n;
    }

    // B) verbo de reproducir + (opcional la/el/cancion/tema) + número al final.
    const verbNum = t.match(
      /\b(?:pon|ponme|ponle|reproduce|reproducir|toca|tocar|escucha|escuchar|oye|oir|dame|selecciona|seleccione|elige|elije|quiero|quisiera|salta|salte|ve|vamos)\b(?:\s+a)?(?:\s+la|\s+el)?(?:\s+(?:cancion|tema|pista|opcion|numero))?\s+([a-z]+|\d{1,2})(?:\s+(?:cancion|tema|pista))?\s*$/,
    );
    if (verbNum) {
      const n = this.wordOrDigitToNumber(verbNum[1]);
      if (n !== null) return n;
    }

    // C) ordinal al final ("la tercera", "la primera cancion"), solo si el texto
    // tiene intención musical, para no capturar preguntas como "cual fue la primera".
    const hasMusicIntent =
      /\b(pon|ponme|ponle|reproduce|reproducir|toca|tocar|escucha|escuchar|oye|oir|dame|selecciona|elige|quiero|quisiera|cancion|tema|pista|musica|numero)\b/.test(t);
    if (hasMusicIntent) {
      const ordinal = t.match(
        /\b(?:la|el)?\s*(primer|primera|primero|segunda|segundo|tercer|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo|novena|noveno|decima|decimo)\b(?:\s+(?:cancion|tema|pista))?\s*$/,
      );
      if (ordinal) {
        const n = this.wordOrDigitToNumber(ordinal[1]);
        if (n !== null) return n;
      }
    }

    // D) En contexto de música (sonando o lista abierta con resultados), aceptar
    // números "pelados": "la 5", "el 6", "cancion 5" o simplemente "cinco".
    if (this.currentVideoId || (this.showMusicPanel && this.musicResults.length > 0)) {
      const bare = t.match(
        /^(?:pon\s+|reproduce\s+|toca\s+|escucha\s+|dame\s+|quiero\s+)?(?:la\s+|el\s+)?(?:cancion\s+|tema\s+|pista\s+|numero\s+|opcion\s+)?([a-z]+|\d{1,2})$/,
      );
      if (bare) {
        const n = this.wordOrDigitToNumber(bare[1]);
        if (n !== null) return n;
      }
    }

    return null;
  }

  private normalizeMusicControl(text: string): string {
    return this.normalizeCommandText(text)
      .replace(/^\s*oye[,!]\s*/, '')
      .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(?:(?:hola|geria\s?bot|asistente|por favor|porfa|a ver|y|ahora|me|puedes|podrias|puede|podria)\s+)+/, '')
      .replace(/(?:\s+(?:por favor|porfa|gracias|geriabot))+$/, '');
  }

  private detectPlaybackControl(command: string): MusicCommand | null {
    const playing = Boolean(this.currentVideoId);
    const audioTarget = /\b(volumen|sonido|audio|musica)\b/.test(command);
    const musicTarget = /\b(musica|cancion|tema|pista|video|reproduccion|sonido|audio)\b/.test(command);
    const short = playing && /^\S+(?: (?:un poco|un poquito|un toque|mas))?$/.test(command);

    if (/^(?:silencia|silencie|silenciala|silencialo|silenciar|mutea|mutealo|mutear|enmudece|quita el sonido|quita el audio)\b/.test(command) ||
        (playing && /^(?:silencio|mudo|sin sonido|callate|calla)$/.test(command))) {
      return { type: 'mute' };
    }
    if (((audioTarget || short) && /^(?:sube|suba|subeme|subele|subelo|subir|aumenta|aumente|aumentar|incrementa)\b/.test(command)) ||
        (playing && /^(?:un poco )?mas (?:alto|fuerte|duro|volumen)$/.test(command))) {
      return { type: 'volumeUp' };
    }
    if (((audioTarget || short) && /^(?:baja|baje|bajame|bajeme|bajale|bajele|bajalo|bajela|bajar|reduce|reduzca|reducir|disminuye|disminuya|disminuir)\b/.test(command)) ||
        (playing && /^(?:(?:un poco )?mas (?:bajo|suave|despacio|bajito)|menos (?:volumen|sonido))$/.test(command))) {
      return { type: 'volumeDown' };
    }
    if ((musicTarget && /^(?:deten|detenga|detener|para|pare|parar|apaga|apague|apagar|quita|quitar|corta|cortar|termina|terminar|ya no)\b/.test(command)) ||
        (playing && /^(?:apagala|apagalo|parala|paralo|cortala|cortalo|detenla|detenlo)$/.test(command))) {
      return { type: 'stop' };
    }

    const nextTarget = command
      .replace(/^(?:pon|ponme|ponle|pasa|pase|pasar|salta|salte|saltar|cambia|cambie|sigue|siga|reproduce|toca|vamos) (?:(?:a escuchar|a|con|de|por) )?/, '')
      .replace(/^(?:la|el) /, '');
    const next = /^(?:siguien(?:te?)?|proxim[ao]|que sigue|otra(?: cancion| musica| pista)?|otro (?:tema|video))(?: (?:cancion|tema|pista|video))?$/;
    if (next.test(nextTarget) || /^(?:cambia|cambie) (?:de|la|el) (?:cancion|musica|tema|pista)$/.test(command) ||
        (playing && /^(?:adelanta|cambia|pasala|saltala)$/.test(command))) {
      return { type: 'next' };
    }
    if (playing && (((short || musicTarget) && /^(?:pausa|pause|pausar|pausala|pausalo|pausame|pausela|detente|deten|stop)\b/.test(command)) ||
        /^(?:en pausa|(?:pon|ponme|ponle|deja|dejala) (?:la musica |la cancion |el video )?(?:en )?pausa)$/.test(command))) {
      return { type: 'pause' };
    }
    if (playing && (((short || musicTarget) && /^(?:reanuda|reanude|reanudar|reanudala|reanudalo|continua|continue|continuar|continuala|resume|sigue|siga|seguir|segui|play)\b/.test(command)) ||
        /^(?:dale|ponle|pon) play$/.test(command) || /^vuelve a reproducir(?: (?:la musica|la cancion|el video))?$/.test(command))) {
      return { type: 'resume' };
    }
    return null;
  }

  private detectMusicCommand(text: string): MusicCommand | null {
    text = text.trim().replace(/[.!?¡¿]+$/, '').trim().replace(/[, ]+por favor$/i, '');
    const t = this.normalizeCommandText(text);
    const playing = !!this.currentVideoId;
    const panelOpen = this.showMusicPanel;
    const controlText = this.normalizeMusicControl(text);
    if (playing && /^(?:no|nunca)\b/.test(controlText)) return null;

    if (this.musicRecommendation) {
      if (/^(?:si(?:[, ]+(?:gracias|ponla|reproducela|quiero escucharla))?|claro|dale|adelante|ponla|reproducela|quiero escucharla)$/.test(t)) {
        return { type: 'acceptRecommendation' };
      }
      if (/^(?:no(?:[, ]+gracias)?|cancela|cancelar|mejor no|no quiero|olvidalo)$/.test(t)) {
        return { type: 'declineRecommendation' };
      }
    }
    // No le robamos al chat el "cierra la conversación".
    const chatTarget = /\b(conversacion|transcripcion|chat|mensajes|dialogo)\b/.test(t);
    const musicTarget = /\b(lista|ventana|reproduccion|reproductor|musica|cancion|tema|pista|video|youtube|panel)\b/.test(t);

    const control = !chatTarget && this.detectPlaybackControl(controlText);
    if (control) return control;

    // ── Cerrar la lista/ventana de música ──────────────────────────────
    // Fluido: basta "cierra", "ciérralo", "quítalo", "oculta eso" si el panel
    // está abierto y no se refiere a la conversación.
    const close = /^(?:cierra|cerrar|cierralo|cierrala|cierre|quita|quitar|quitalo|quitala|oculta|ocultar|ocultalo|esconde|esconder|guarda|minimiza|saca)\b/;
    const briefClose = /^\S+(?: (?:eso|esto|lo|la))?$/.test(controlText);
    if (!chatTarget && close.test(controlText) && (musicTarget || (panelOpen && briefClose))) {
      return { type: 'close' };
    }

    // ── Abrir la lista/ventana ─────────────────────────────────────────
    if (/\b(abre|abrir|abreme|muestra|muestrame|ensena|ensename|ver|despliega)\b/.test(t) &&
        /\b(lista|ventana|reproduccion|reproductor|musica|panel|canciones|youtube)\b/.test(t)) {
      return { type: 'open' };
    }

    if (/\b(reproduce|pon|toca)\b.*\b(primera|primer resultado|la uno|numero uno)\b/.test(t)) {
      return { type: 'first' };
    }

    // Reproducir una canción por su número: "pon la número 3", "reproduce la
    // tercera", "la canción dos", "escuchar la 5", "la 6" o solo "cinco".
    const numbered = this.detectSongNumber(t);
    if (numbered !== null) {
      return { type: 'play', index: numbered - 1 };
    }

    if (playing && !/^(?:pon|ponme|ponle|reproduce|reproducir|toca|tocar|busca|buscame|buscar|escucha|escuchar|escuchemos|oye|oir|oigamos|quiero|quisiera|recomienda|recomiendame|musica|cancion|canciones)\b/.test(controlText)) {
      return null;
    }

    const genericRequest = /(?:^|\b(?:pon|ponme|ponle|reproduce|reproducir|toca|tocar|busca|buscame|buscar|escucha|escuchar|escuchemos|oir|oigamos|recomienda|recomiendame|quiero)\s+)(?:algo de\s+|(?:la|las|una|unas)\s+)?(?:musica|cancion|canciones)$/;
    if (genericRequest.test(t)) {
      return { type: 'recommend' };
    }

    const genre = t.match(/\bmusica\s+(?!de\s)(.+)$/);
    if (genre?.[1] && /^(?:musica\b)|\b(?:pon|ponme|ponle|reproduce|toca|busca|escuchar|escucha|oir)\b/.test(t)) {
      return { type: 'search', query: text.slice(-genre[0].length) };
    }

    const patterns = [
      /(?:pon|ponme|ponle|reproduce|reproducir|toca|tocar|busca|buscar|escucha|escuchar|escuchemos|oye|oir|oigamos|quiero escuchar|quiero oir|quisiera escuchar)\s+(?:la\s+|el\s+|las\s+|los\s+)?(?:musica|cancion|canciones|tema|el tema|la cancion)?\s*(?:de\s+)?(.+)/,
      /(?:musica|cancion|canciones)\s+(?:de\s+)?(.+)/,
      /(?:poner|buscar|reproducir)\s+(?:musica|cancion|canciones|el tema)?\s*(?:de\s+)?(.+)/,
      /(?:quiero|queria|quisiera)\s+(?:escuchar|oir)\s+(.+)/,
    ];
    for (const pattern of patterns) {
      const match = t.match(pattern);
      if (match?.[1]) return { type: 'search', query: text.slice(-match[1].length).trim() };
    }
    if (this.awaitingMusicQuery && t && !this.detectChatCommand(text)) {
      return /^(?:no|nada|cancela|cancelar|olvidalo|no gracias)$/.test(t)
        ? { type: 'close' }
        : { type: 'search', query: text };
    }
    return null;
  }

  toggleListening(): void {
    if (this.isSpeaking) {
      this.conversationEnabled = true;
      this.userSpeechPhase = 'interrupted';
      this.interruptSpeech();
      setTimeout(() => this.startRecognition(), 120);
      return;
    }

    if (this.conversationEnabled || this.recognizing) {
      this.conversationEnabled = false;
      this.musicIntentController?.abort();
      this.clearRecognitionRestart();
      this.clearInterruptionDetection();
      this.stopRecognition();
      this.releaseMusicMicrophone();
      return;
    }

    this.conversationEnabled = true;
    this.userSpeechPhase = 'idle';
    this.startRecognition();
  }

  private startRecognition(purpose: RecognitionPurpose = 'conversation'): void {
    if (purpose === 'conversation') {
      this.clearRecognitionRestart();
    }

    if (
      !this.conversationEnabled ||
      this.settingsOpen ||
      this.managerOpen ||
      this.profileSelectionOpen ||
      this.settingsUnlockOpen ||
      this.isThinking ||
      (purpose === 'conversation' && this.isSpeaking) ||
      (purpose === 'interruption' && !this.isSpeaking)
    ) {
      return;
    }

    if (this.recognizing) {
      return;
    }

    try {
      this.recognition = this.createRecognition(purpose);

      if (!this.recognition) {
        this.reply = 'Tu navegador no soporta reconocimiento de voz.';
        this.conversationEnabled = false;
        this.status = 'microfono apagado';
        return;
      }

      const useMusicMicrophone = purpose === 'conversation' && Boolean(this.currentVideoId) &&
        !this.musicMicrophoneUnavailable && this.supportsMusicMicrophone();
      if (useMusicMicrophone && this.musicMicrophone?.readyState !== 'live') {
        this.recognition = null;
        this.openMusicMicrophone();
        return;
      }
      if (useMusicMicrophone && this.musicMicrophone) {
        try {
          this.recognition.start(this.musicMicrophone);
        } catch {
          this.releaseMusicMicrophone();
          this.musicMicrophoneUnavailable = true;
          this.recognition.start();
        }
      } else {
        this.recognition.start();
      }
      this.recognizing = true;
      this.status = purpose === 'interruption' ? 'asistente hablando' : 'escuchando';
    } catch (e) {
      console.error('No se pudo iniciar reconocimiento', e);
      this.recognizing = false;
      this.recognition = null;
      this.status = this.conversationEnabled ? 'listo para escuchar' : 'microfono apagado';
      this.scheduleRecognitionRestart(350);
    }
  }

  private supportsMusicMicrophone(): boolean {
    // Los navegadores sin este parámetro pueden ignorar la pista sin lanzar error.
    const chromium = navigator.userAgent.match(/\b(?:Chrome|Chromium)\/(\d+)/);
    return Number(chromium?.[1]) >= 135 && !/Android/.test(navigator.userAgent) &&
      Boolean(navigator.mediaDevices?.getUserMedia);
  }

  private openMusicMicrophone(): void {
    if (this.musicMicrophoneRequest) return;
    this.musicMicrophone?.stop();
    const request = navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.musicMicrophoneRequest = request;
    void request.then(stream => {
      if (this.musicMicrophoneRequest === request) {
        this.musicMicrophone = stream.getAudioTracks()[0] ?? null;
        this.musicMicrophoneUnavailable = !this.musicMicrophone;
      } else {
        stream.getTracks().forEach(track => track.stop());
      }
    }, () => {
      if (this.musicMicrophoneRequest === request) this.musicMicrophoneUnavailable = true;
    }).finally(() => {
      if (this.musicMicrophoneRequest !== request) return;
      this.musicMicrophoneRequest = null;
      this.startRecognition();
    });
  }

  private releaseMusicMicrophone(): void {
    this.musicMicrophoneRequest = null;
    this.musicMicrophoneUnavailable = false;
    this.musicMicrophone?.stop();
    this.musicMicrophone = null;
  }

  private createRecognition(purpose: RecognitionPurpose): SpeechRecognitionInstance | null {
    const windowWithSpeech = window as Window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const SpeechRecognition =
      windowWithSpeech.SpeechRecognition ?? windowWithSpeech.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      return null;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language.toLowerCase().startsWith('es') ? navigator.language : 'es-PE';
    recognition.interimResults = true;
    recognition.maxAlternatives = purpose === 'conversation' ? 3 : 1;
    recognition.continuous = purpose === 'conversation';
    let interruptionSpeechStartedAt = 0;
    let finalizedResults = 0;
    recognition.onspeechstart = () => this.zone.run(() => {
      if (this.recognition !== recognition) return;
      if (purpose === 'interruption') {
        interruptionSpeechStartedAt = Date.now();
        return;
      }
      this.handleUserSpeechStart();
    });
    recognition.onspeechend = () => this.zone.run(() => {
      if (this.recognition === recognition && purpose === 'conversation') this.handleUserSpeechPause();
    });
    recognition.onaudioend = () => this.zone.run(() => {
      if (this.recognition === recognition && purpose === 'conversation' && this.speechFragments.length) {
        this.handleUserSpeechPause();
      }
    });
    recognition.onresult = (event) => this.zone.run(() => {
      if (this.recognition !== recognition || !this.conversationEnabled || Date.now() < this.listenIgnoreUntil) {
        return;
      }

      if (purpose === 'interruption') {
        const result = event.results[event.results.length - 1];
        const alternative = result[0];
        const text = alternative.transcript.trim();
        const speechDuration = interruptionSpeechStartedAt > 0
          ? Date.now() - interruptionSpeechStartedAt
          : 0;

        // Esperamos una frase final reconocible: onspeechstart por sí solo también
        // se dispara con golpes, gritos, televisión y eco de los parlantes.
        if (result.isFinal !== false && this.isDismissReminderCommand(text)) {
          this.stopRecognition(false);
          this.interruptSpeech();
          this.dismissReminder();
          return;
        }
        if (result.isFinal !== false && this.isHumanInterruption(text, alternative.confidence, speechDuration)) {
          this.stopRecognition(false);
          this.interruptSpeech();
          this.speechFragments.push({ text, alternatives: [] });
          this.handleUserSpeechPause();
        }
        return;
      }

      if (this.isSpeaking || this.isThinking) {
        return;
      }

      while (finalizedResults < event.results.length) {
        const result = event.results[finalizedResults];
        if (result.isFinal === false) {
          this.handleUserSpeechStart();
          return;
        }
        finalizedResults++;
        const fragment = result[0].transcript.trim();
        if (!fragment) continue;
        const alternatives = this.currentVideoId
          ? Array.from(result).slice(1).map(item => item.transcript.trim()).filter(Boolean)
          : [];
        this.speechFragments.push({ text: fragment, alternatives });
      }
      if (this.speechFragments.length) this.handleUserSpeechPause();
    });
    recognition.onend = () => this.zone.run(() => {
      if (this.recognition !== recognition) return;
      this.recognizing = false;
      if (this.recognition === recognition) {
        this.recognition = null;
      }

      if (purpose === 'interruption') {
        if (this.conversationEnabled && this.isSpeaking) {
          this.status = 'asistente hablando';
          this.startInterruptionDetection(250);
          return;
        }

        if (this.conversationEnabled && !this.isThinking) {
          this.scheduleRecognitionRestart(250);
        }
        return;
      }

      if (this.conversationEnabled && !this.isSpeaking && !this.isThinking) {
        if (this.speechFragments.length && this.pauseTimer === null) this.handleUserSpeechPause();
        this.scheduleRecognitionRestart(250);
        return;
      }

      if (this.isSpeaking) {
        this.status = 'hablando';
        return;
      }

      this.status = this.conversationEnabled ? 'listo para escuchar' : 'microfono apagado';
    });
    recognition.onerror = (event) => this.zone.run(() => {
      if (this.recognition !== recognition) return;
      const error = (event as { error?: string }).error ?? '';
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        if (purpose === 'interruption') {
          this.recognizing = false;
          this.recognition = null;
          return;
        }
        this.deactivateAssistantVoice();
        this.reply = 'Activa el permiso del micrófono en tu navegador para que pueda escucharte.';
        return;
      }
      if (purpose === 'conversation' && error === 'audio-capture' && this.musicMicrophone) {
        this.releaseMusicMicrophone();
        this.musicMicrophoneUnavailable = true;
      }
      if (error !== 'no-speech' && error !== 'aborted') {
        console.error('Recognition error', event);
      }
      this.recognizing = false;
      if (this.recognition === recognition) {
        this.recognition = null;
      }

      if (purpose === 'interruption') {
        if (this.conversationEnabled && this.isSpeaking) {
          this.status = 'asistente hablando';
          return;
        }

        if (this.conversationEnabled && !this.isThinking) {
          this.scheduleRecognitionRestart(350);
        }
        return;
      }

      if (this.conversationEnabled && !this.isSpeaking && !this.isThinking) {
        if (this.speechFragments.length && this.pauseTimer === null) this.handleUserSpeechPause();
        if (!this.speechFragments.length) this.status = 'listo para escuchar';
        this.scheduleRecognitionRestart(error === 'no-speech' ? 900 : 500);
        return;
      }

      if (this.isSpeaking) {
        this.status = 'hablando';
        return;
      }

      this.status = 'microfono apagado';
    });

    return recognition;
  }

  private stopRecognition(updateStatus = true): void {
    const recognition = this.recognition;
    this.recognition = null;
    this.clearPauseTimer();
    this.speechFragments = [];
    try {
      recognition?.stop();
    } catch {
      // Some browsers throw if stop is called after recognition has already ended.
    }

    this.recognizing = false;
    if (updateStatus) {
      this.status = this.conversationEnabled ? 'listo para escuchar' : 'microfono apagado';
    }
  }

  private suspendAssistantVoice(): void {
    this.resumeVoiceAfterPanel ||= this.conversationEnabled;
    this.deactivateAssistantVoice();
  }

  private resumeAssistantVoice(): void {
    if (this.settingsOpen || this.managerOpen || this.profileSelectionOpen || this.settingsUnlockOpen) return;
    const shouldResume = this.resumeVoiceAfterPanel;
    this.resumeVoiceAfterPanel = false;
    if (shouldResume) {
      this.conversationEnabled = true;
      this.startRecognition();
    }
  }

  private deactivateAssistantVoice(): void {
    this.voiceGeneration++;
    this.awaitingMusicQuery = false;
    this.musicRecommendation = null;
    this.pendingPromptController?.abort();
    this.pendingPromptController = null;
    this.musicIntentController?.abort();
    this.conversationEnabled = false;
    this.clearRecognitionRestart();
    this.clearInterruptionDetection();
    this.clearPauseTimer();
    this.speechFragments = [];

    const activeRecognition = this.recognition;
    this.recognition = null;
    if (activeRecognition) {
      activeRecognition.onresult = null;
      activeRecognition.onend = null;
      activeRecognition.onerror = null;
      activeRecognition.onspeechstart = null;
      activeRecognition.onspeechend = null;
      activeRecognition.onaudioend = null;
      try {
        activeRecognition.abort?.();
      } catch {
        // El reconocimiento puede haber terminado justo antes de cancelarlo.
      }
    }

    this.releaseMusicMicrophone();
    if (window.speechSynthesis) {
      speechSynthesis.cancel();
    }

    this.recognizing = false;
    this.isSpeaking = false;
    this.isThinking = false;
    this.listenIgnoreUntil = 0;
    this.stopSpeechMouthMotion();
    this.assistantSpeechPhase = 'idle';
    this.userSpeechPhase = 'idle';
    this.status = 'microfono apagado';
  }

  private scheduleRecognitionRestart(delayMs: number): void {
    this.clearRecognitionRestart();

    if (!this.conversationEnabled) {
      return;
    }

    this.recognitionRestartTimer = window.setTimeout(() => {
      this.recognitionRestartTimer = null;
      this.startRecognition();
    }, delayMs);
  }

  private clearRecognitionRestart(): void {
    if (this.recognitionRestartTimer !== null) {
      window.clearTimeout(this.recognitionRestartTimer);
      this.recognitionRestartTimer = null;
    }
  }

  private clearInterruptionDetection(): void {
    if (this.interruptionDetectionTimer !== null) {
      window.clearTimeout(this.interruptionDetectionTimer);
      this.interruptionDetectionTimer = null;
    }
  }

  private handleUserSpeechStart(): void {
    if (Date.now() < this.listenIgnoreUntil) {
      return;
    }

    this.clearPauseTimer();
    this.musicIntentController?.abort();

    if (this.isSpeaking) {
      this.userSpeechPhase = 'interrupted';
      this.status = 'interrupcion detectada';
      this.conversationEnabled = true;
      this.interruptSpeech();
      setTimeout(() => this.startRecognition(), 120);
      return;
    }

    this.userSpeechPhase = 'speaking';
    this.status = 'usuario hablando';
  }

  private handleUserSpeechPause(): void {
    if (this.isSpeaking || this.isThinking) {
      return;
    }

    this.userSpeechPhase = 'paused';
    this.status = 'pausa detectada';
    this.clearPauseTimer();
    const delay = this.currentVideoId ? 650 : this.speechPauseMs;
    this.pauseTimer = window.setTimeout(() => this.submitRecognizedSpeech(), delay);
  }

  private submitRecognizedSpeech(): void {
    this.clearPauseTimer();
    const fragments = this.speechFragments;
    this.speechFragments = [];
    if (!this.conversationEnabled || this.isSpeaking || this.isThinking) return;

    const text = fragments.map(fragment => fragment.text).join(' ');
    if (!text) {
      this.userSpeechPhase = 'idle';
      return;
    }
    let musicCommand = this.detectMusicCommand(text);
    let commandText = text;
    if (this.currentVideoId && !musicCommand && fragments.length === 1 &&
        !/\b(?:no|nunca)\b/.test(this.normalizeMusicControl(text))) {
      for (const alternative of fragments[0].alternatives) {
        musicCommand = this.detectPlaybackControl(this.normalizeMusicControl(alternative));
        if (musicCommand) {
          commandText = alternative;
          break;
        }
      }
    }
    if (this.tryHandleVoiceCommand(text, musicCommand)) {
      this.transcript = commandText;
      return;
    }
    if (this.currentVideoId) {
      this.keepListeningAfterControl();
      if (!musicCommand) void this.interpretMusicControl(text);
      return;
    }

    this.transcript = text;
    this.stopRecognition(false);
    void this.sendPromptToBackend(text);
  }

  private async interpretMusicControl(text: string): Promise<void> {
    if (text.length > 300 || !/\p{L}/u.test(text)) return;
    this.musicIntentController?.abort();
    const controller = new AbortController();
    this.musicIntentController = controller;
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const intent = await this.musicService.interpretControl(text, this.musicPaused, controller.signal);
      if (intent && !controller.signal.aborted) {
        this.transcript = text;
        this.handleMusicCommand({ type: intent });
      }
    } catch {
      // El clasificador puede tardar o estar caído. La escucha sigue activa.
    } finally {
      window.clearTimeout(timeout);
      if (this.musicIntentController === controller) this.musicIntentController = null;
    }
  }

  private clearPauseTimer(): void {
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  // Detecta y ejecuta cualquier comando de voz local (música o conversación)
  // ANTES de tocar la UI de "pensando", para que una orden no muestre el chat
  // ni gaste el backend por error. Devuelve true si el texto era un comando.
  private tryHandleVoiceCommand(text: string, musicCommand: MusicCommand | null): boolean {
    if (this.isCloseAnyWindowCommand(text)) {
      this.closeEveryOpenWindow();
      this.isThinking = false;
      this.reply = 'Listo, cerré la ventana.';
      this.speak(this.reply);
      return true;
    }

    if (musicCommand && (!this.currentVideoId || musicCommand.type !== 'open')) {
      this.handleMusicCommand(musicCommand);
      return true;
    }

    const contactsCommand = this.detectContactsCommand(text);
    const normalized = this.normalizeMusicControl(text);
    if (contactsCommand && (!this.currentVideoId || /\b(?:contactos?|telefonos?)\b/.test(normalized) || /^llama(?:r)? a\b/.test(normalized))) {
      this.handleContactsCommand(contactsCommand);
      return true;
    }

    const chatCommand = this.detectChatCommand(text);
    if (chatCommand) {
      this.handleChatCommand(chatCommand);
      return true;
    }

    return false;
  }

  private handleContactsCommand(action: 'open' | 'close'): void {
    this.isThinking = false;
    if (action === 'close') {
      this.closeContactsPanel();
      this.reply = 'Listo, cerré los contactos.';
      this.speak(this.reply);
      return;
    }

    this.showContactsPanel = true;
    this.reply = this.knownContacts.length > 0
      ? 'Aquí tienes las personas conocidas y sus números.'
      : 'Todavía no hay personas ni números guardados en la ficha.';
    this.speak(this.reply);
  }

  private handleChatCommand(action: 'open' | 'close'): void {
    this.isThinking = false;

    if (action === 'close') {
      this.closeChatPanel();
      this.reply = 'Listo, cerré la conversación.';
      this.speak(this.reply);
      return;
    }

    this.openChatPanel();
    this.reply = 'Aquí tienes la conversación.';
    this.speak(this.reply);
  }

  private async sendPromptToBackend(text: string): Promise<void> {
    this.userSpeechPhase = 'ended';

    this.isThinking = true;
    this.status = 'pensando';
    this.reply = 'Escribiendo...';
    this.showChatPanel = true;

    // Cortafuegos: si el backend no responde en 25 s abortamos para que la
    // conversación no se quede colgada en "pensando".
    const voiceGeneration = this.voiceGeneration;
    const controller = new AbortController();
    this.pendingPromptController = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 25000);

    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: this.api.headers(),
        body: JSON.stringify({ prompt: text, profile: this.profile, profileId: this.activeProfileId }),
        signal: controller.signal,
      });
      const textReply = await response.text();
      if (voiceGeneration !== this.voiceGeneration) return;

      if (!response.ok) {
        this.reply = 'Tuve un problema para responder. ¿Puedes repetirlo?';
        console.error('Backend respondió con error', response.status, textReply);
        this.speak(this.reply);
        return;
      }

      const cleanReply = textReply.trim();
      if (!cleanReply) {
        this.reply = 'No recibí respuesta. ¿Puedes repetirlo?';
        this.speak(this.reply);
        return;
      }

      this.reply = cleanReply;
      this.speak(cleanReply);
    } catch (error) {
      if (voiceGeneration !== this.voiceGeneration) return;
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      this.reply = aborted
        ? 'Estoy tardando en responder. Intenta de nuevo, por favor.'
        : 'No pude conectarme. Revisa tu conexión e inténtalo otra vez.';
      console.error('Fallo al contactar el backend', error);
      this.speak(this.reply);
    } finally {
      window.clearTimeout(timeoutId);
      if (this.pendingPromptController === controller) this.pendingPromptController = null;
    }
  }

  private handleMusicCommand(musicCommand: MusicCommand): void {
    this.musicIntentController?.abort();
    this.showMusicPanel = true;
    this.openChatPanel();
    // Un comando de música nunca debe quedar en estado "pensando".
    this.isThinking = false;

    switch (musicCommand.type) {
      case 'close':
        this.closeMusicPanel();
        this.reply = 'Listo, cerré la lista de música.';
        this.speak(this.reply);
        return;

      case 'open':
        this.openMusicPanel();
        this.reply = this.musicResults.length > 0
          ? 'Aquí tienes la lista de música.'
          : this.musicLoading
            ? 'Estoy buscando música para ti.'
            : this.musicSearchQuestion;
        this.awaitingMusicQuery = !this.musicLoading && this.musicResults.length === 0;
        this.speak(this.reply);
        return;

      case 'stop':
        this.awaitingMusicQuery = false;
        this.musicRecommendation = null;
        this.musicSearchId++;
        this.musicLoading = false;
        this.stopMusic();
        this.reply = 'Listo, detuve la música.';
        this.speak(this.reply);
        return;

      case 'first':
        this.playSongAt(0);
        return;

      case 'play':
        if (this.musicResults.length === 0) {
          this.reply = 'Primero dime qué música quieres y luego elígela por su número.';
          this.speak(this.reply);
          return;
        }
        if (musicCommand.index < 0 || musicCommand.index >= this.musicResults.length) {
          this.reply = `Tengo ${this.musicResults.length} canciones en la lista. Dime un número del 1 al ${this.musicResults.length}.`;
          this.speak(this.reply);
          return;
        }
        this.playSongAt(musicCommand.index);
        return;

      case 'next':
        this.playNextSong();
        return;

      case 'pause':
        this.pauseMusic();
        this.reply = 'Pausado.';
        this.keepListeningAfterControl();
        return;

      case 'resume':
        this.resumeMusic();
        this.reply = 'Sigo la música.';
        this.keepListeningAfterControl();
        return;

      case 'volumeUp':
        this.volumeUp();
        this.reply = `Volumen al ${this.musicVolume} por ciento.`;
        this.keepListeningAfterControl();
        return;

      case 'volumeDown':
        this.volumeDown();
        this.reply = `Volumen al ${this.musicVolume} por ciento.`;
        this.keepListeningAfterControl();
        return;

      case 'mute':
        this.muteMusic();
        this.reply = 'Silencié la música.';
        this.keepListeningAfterControl();
        return;

      case 'recommend': {
        const query = this.preferredMusicQuery();
        if (!query) {
          this.awaitingMusicQuery = true;
          this.musicQuery = '';
          this.musicError = '';
          this.selectedPanel = 'music';
          this.reply = this.musicSearchQuestion;
          this.speak(this.reply);
        } else {
          this.reply = '';
          void this.searchMusic(query, true, true);
        }
        return;
      }

      case 'acceptRecommendation':
      case 'declineRecommendation':
        this.confirmMusicRecommendation(musicCommand.type === 'acceptRecommendation');
        return;

      case 'search':
        this.reply = 'Buscando música…';
        void this.searchMusic(musicCommand.query, true);
        return;
    }
  }

  private finishThinking(): void {
    this.isThinking = false;
    this.status = this.conversationEnabled ? 'listo para escuchar' : 'microfono apagado';
    this.scheduleRecognitionRestart(250);
  }

  // Para comandos rápidos (volumen, pausa) que no hablan: no interrumpimos la
  // canción con voz, pero dejamos el micrófono listo para el siguiente comando.
  private keepListeningAfterControl(): void {
    this.isThinking = false;
    this.userSpeechPhase = 'idle';
    this.assistantSpeechPhase = 'idle';
    this.listenIgnoreUntil = 0;
    if (this.conversationEnabled) {
      this.status = 'escuchando';
      if (!this.recognizing) this.scheduleRecognitionRestart(0);
    } else {
      this.status = 'microfono apagado';
    }
  }

  private speak(text: string, afterSpeech?: () => void, isReminder = false): void {
    if (this.settingsOpen || this.managerOpen || this.profileSelectionOpen || this.settingsUnlockOpen) return;
    if (!window.speechSynthesis) {
      this.finishThinking();
      afterSpeech?.();
      return;
    }

    this.isThinking = false;
    this.isSpeaking = true;
    this.assistantSpeechPhase = 'started';
    this.userSpeechPhase = 'idle';
    this.status = 'hablando';
    this.stopRecognition(false);

    const utterance = new SpeechSynthesisUtterance(text);
    this.reminderSpeaking = isReminder;
    utterance.lang = 'es-ES';
    utterance.onstart = () => this.zone.run(() => {
      this.assistantSpeechPhase = 'started';
      this.status = 'asistente hablando';
      this.startSpeechMouthMotion();
      // Activa el reconocimiento paralelo para que una frase humana pueda
      // interrumpir la síntesis sin necesidad de pulsar el botón.
      if (!afterSpeech) this.startInterruptionDetection(650);
    });
    utterance.onpause = () => this.zone.run(() => {
      this.assistantSpeechPhase = 'paused';
      this.status = 'asistente en pausa';
      this.stopSpeechMouthMotion();
    });
    utterance.onresume = () => this.zone.run(() => {
      this.assistantSpeechPhase = 'started';
      this.status = 'asistente hablando';
      this.startSpeechMouthMotion();
    });
    utterance.onboundary = () => this.pulseSpeechMouth();
    utterance.onend = () => this.zone.run(() => {
      if (isReminder) this.reminderSpeaking = false;
      this.isSpeaking = false;
      this.stopSpeechMouthMotion();
      this.clearInterruptionDetection();

      if (this.speechInterrupted) {
        this.speechInterrupted = false;
        return;
      }

      this.assistantSpeechPhase = 'ended';
      this.listenIgnoreUntil = Date.now() + 250;
      this.status = this.conversationEnabled ? 'escuchando' : 'microfono apagado';
      this.scheduleRecognitionRestart(300);
      afterSpeech?.();
    });
    utterance.onerror = () => this.zone.run(() => {
      const canceled = this.speechInterrupted;
      this.speechInterrupted = false;
      if (isReminder) this.reminderSpeaking = false;
      this.isSpeaking = false;
      this.stopSpeechMouthMotion();
      this.clearInterruptionDetection();
      this.assistantSpeechPhase = 'ended';
      this.status = this.conversationEnabled ? 'listo para escuchar' : 'microfono apagado';
      this.scheduleRecognitionRestart(250);
      if (!canceled) afterSpeech?.();
    });

    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }

  private startSpeechMouthMotion(): void {
    this.clearSpeechMouthTimer();
    this.pulseSpeechMouth();
    this.speechMouthTimer = window.setInterval(() => this.pulseSpeechMouth(), 220);
  }

  private pulseSpeechMouth(): void {
    if (!this.isSpeaking) {
      return;
    }

    this.speechMouthOpen = true;
    window.setTimeout(() => {
      this.speechMouthOpen = false;
    }, 110);
  }

  private stopSpeechMouthMotion(): void {
    this.clearSpeechMouthTimer();
    this.speechMouthOpen = false;
  }

  private clearSpeechMouthTimer(): void {
    if (this.speechMouthTimer !== null) {
      window.clearInterval(this.speechMouthTimer);
      this.speechMouthTimer = null;
    }
  }

  private isHumanInterruption(text: string, confidence = 0, durationMs = 0): boolean {
    const normalized = this.normalizeCommandText(text)
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized || normalized.length < 3) {
      return false;
    }

    const words = normalized.split(' ').filter((word) => word.length > 1);
    const explicitSingleWord = /^(geria|oye|para|basta|espera|detente|escucha|no|si)$/.test(normalized);
    if (words.length < 2 && !explicitSingleWord) {
      return false;
    }

    // Algunos motores informan confianza 0 cuando no la calculan. Solo se
    // descartan resultados cuando sí existe una puntuación y es muy baja.
    if (confidence > 0 && confidence < 0.35) {
      return false;
    }
    if (durationMs > 0 && durationMs < 250 && !explicitSingleWord) {
      return false;
    }

    // Evita que el micrófono confunda la propia voz sintetizada de GeriaBot
    // con una interrupción del usuario.
    const spokenReply = this.normalizeCommandText(this.reply)
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (spokenReply && normalized.length >= 4 && spokenReply.includes(normalized)) {
      return false;
    }

    return true;
  }

  private startReminderClock(): void {
    if (this.reminderTimer !== null) {
      window.clearInterval(this.reminderTimer);
    }
    this.checkScheduledReminders();
    this.reminderTimer = window.setInterval(() => this.checkScheduledReminders(), 15000);
  }

  private checkScheduledReminders(): void {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const reminders: Array<{ key: string; title: string; message: string; time: string }> = [];

    if (this.profile.wakeTime === time) {
      reminders.push({ key: 'wake', title: 'Alarma para despertar', message: 'Es hora de levantarse.', time });
    }
    if (this.profile.sleepTime === time) {
      reminders.push({ key: 'sleep', title: 'Recordatorio para dormir', message: 'Es hora de prepararte para dormir.', time });
    }

    if (this.profile.requiresMedication) {
      const dueMedications = this.profile.medications.filter((medication) => medication.schedule === time);
      if (dueMedications.length > 0) {
        const description = dueMedications.map((medication) => {
          const name = medication.name?.trim() || 'tu medicamento';
          const appearance = medication.colorOrShape?.trim();
          return appearance ? `${name}, ${appearance}` : name;
        }).join('; ');
        reminders.push({
          key: `medication-${time}`,
          title: 'Hora de tus pastillas',
          message: `Debes tomar: ${description}.`,
          time,
        });
      }
    }

    for (const reminder of reminders) {
      const dailyKey = `${day}-${reminder.key}`;
      if (this.triggeredReminders.has(dailyKey)) continue;
      this.triggeredReminders.add(dailyKey);
      if (this.activeReminder) this.pendingReminders.push(reminder);
      else this.showReminder(reminder);
    }
  }

  private showReminder(reminder: { title: string; message: string; time: string }): void {
    this.reminderPosition = null;
    this.activeReminder = reminder;
    this.reply = reminder.message;
    this.playReminderAlarm();
    if (!this.settingsOpen && !this.managerOpen && !this.profileSelectionOpen && !this.settingsUnlockOpen) {
      this.conversationEnabled = true;
      this.speak(`${reminder.title}. ${reminder.message}`, undefined, true);
    }
    this.reminderRepeatTimer = window.setInterval(() => {
      if (this.activeReminder === reminder && !this.isSpeaking && !this.isThinking &&
          this.userSpeechPhase !== 'speaking') {
        this.playReminderAlarm();
        this.speak(`${reminder.title}. ${reminder.message}`, undefined, true);
      }
    }, 10000);
  }

  private playReminderAlarm(): void {
    try {
      if (!this.reminderAudio || this.reminderAudio.state === 'closed') this.reminderAudio = new AudioContext();
      const audio = this.reminderAudio;
      void audio.resume().catch(() => {});
      const start = audio.currentTime;
      for (let i = 0; i < 3; i++) {
        const tone = audio.createOscillator();
        const volume = audio.createGain();
        tone.frequency.value = i % 2 ? 660 : 880;
        volume.gain.setValueAtTime  (0.0001, start + i * 0.35);
        volume.gain.exponentialRampToValueAtTime(0.18, start + i * 0.35 + 0.03);
        volume.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.35 + 0.28);
        tone.connect(volume).connect(audio.destination);
        tone.start(start + i * 0.35);
        tone.stop(start + i * 0.35 + 0.3);
      }
    } catch (error) {
      console.error('No se pudo reproducir el sonido de alarma', error);
    }
  }

  private startInterruptionDetection(delayMs = 600): void {
    this.clearInterruptionDetection();

    if (!this.conversationEnabled) {
      return;
    }

    if (delayMs >= 600) {
      this.listenIgnoreUntil = Date.now() + delayMs;
    }

    this.interruptionDetectionTimer = window.setTimeout(() => {
      this.interruptionDetectionTimer = null;
      if (!this.isSpeaking || !this.conversationEnabled) {
        return;
      }

      this.startRecognition('interruption');
    }, delayMs);
  }

  private interruptSpeech(): void {
    this.playbackAttempt++;
    this.clearInterruptionDetection();

    if (window.speechSynthesis) {
      this.speechInterrupted = true;
      speechSynthesis.cancel();
    }

    this.isSpeaking = false;
    this.isThinking = false;
    this.stopSpeechMouthMotion();
    this.assistantSpeechPhase = 'interrupted';
    this.userSpeechPhase = 'interrupted';
    this.listenIgnoreUntil = 0;
    this.status = this.conversationEnabled ? 'escuchando' : 'microfono apagado';
    this.scheduleRecognitionRestart(120);
  }

  get voiceStatusText(): string {
    if (this.assistantSpeechPhase === 'interrupted') return 'Interrupcion detectada';
    if (this.isSpeaking && this.assistantSpeechPhase === 'paused') return 'Asistente en pausa';
    if (this.isSpeaking && this.assistantSpeechPhase === 'started') return 'Asistente hablando';
    if (this.assistantSpeechPhase === 'ended' && !this.recognizing && !this.isThinking) return 'Asistente termino';
    if (this.isSpeaking) return 'Hablando';
    if (this.isThinking) return 'Pensando';
    if (this.userSpeechPhase === 'interrupted') return 'Interrupcion detectada';
    if (this.userSpeechPhase === 'speaking') return 'Usuario hablando';
    if (this.userSpeechPhase === 'paused') return 'Pausa detectada';
    if (this.userSpeechPhase === 'ended') return 'Frase terminada';
    if (this.recognizing) return 'Escuchando';
    if (this.conversationEnabled) return 'Listo para escuchar';
    return 'Microfono apagado';
  }

  get micIcon(): string {
    if (this.isSpeaking) return '!';
    if (this.isThinking) return '...';
    if (this.recognizing || this.conversationEnabled) return 'ON';
    return 'OFF';
  }

  get micLabel(): string {
    if (this.isSpeaking) return 'Puedes interrumpir hablando';
    if (this.isThinking) return 'Procesando tu mensaje';
    if (this.assistantSpeechPhase === 'interrupted') return 'Interrupcion detectada';
    if (this.assistantSpeechPhase === 'ended' && !this.recognizing) return 'Asistente termino';
    if (this.userSpeechPhase === 'interrupted') return 'Interrupcion detectada';
    if (this.userSpeechPhase === 'speaking') return 'Usuario hablando';
    if (this.userSpeechPhase === 'paused') return 'Pausa detectada';
    if (this.userSpeechPhase === 'ended') return 'Frase terminada';
    if (this.recognizing) return 'Escuchando';
    if (this.conversationEnabled) return 'Conversacion activa';
    return 'Microfono apagado';
  }

  get micHelpText(): string {
    if (this.currentVideoId && this.conversationEnabled && !this.isSpeaking && !this.isThinking) {
      return this.musicPaused
        ? 'Música en pausa. Puedes pedirme que siga, cambie de canción o ajuste el volumen.'
        : 'Pídeme con tus palabras que cambie de canción, pause la música o ajuste el volumen.';
    }
    if (this.isSpeaking) return 'Habla y cortare la respuesta para escucharte.';
    if (this.isThinking) return 'Espera un momento.';
    if (this.assistantSpeechPhase === 'interrupted') return 'El usuario corto la respuesta.';
    if (this.assistantSpeechPhase === 'ended' && !this.recognizing) return 'La respuesta termino.';
    if (this.userSpeechPhase === 'interrupted') return 'Corte la respuesta para escucharte.';
    if (this.userSpeechPhase === 'speaking') return 'Sigue hablando, te estoy escuchando.';
    if (this.userSpeechPhase === 'paused') return 'Detecte una pausa breve.';
    if (this.userSpeechPhase === 'ended') return 'Envio tu frase al asistente.';
    if (this.recognizing) return 'Habla ahora con claridad.';
    if (this.conversationEnabled) return 'Te escuchare cuando termines de hablar.';
    return 'Toca el microfono una vez para iniciar la conversacion.';
  }
}
