import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { AppComponent } from './app.component';
import { AuthService, MusicService, ProfileService } from './core/services';
import { SpeechRecognitionEventLike, SpeechRecognitionInstance } from './models';

const user = { id: 1, name: 'Apoderado', email: 'test@example.com', provider: 'email' as const };

describe('Entrada a perfiles', () => {
  let auth: AuthService;
  let profiles: ProfileService;

  beforeEach(async () => {
    localStorage.removeItem('geriafab_auth_session');
    localStorage.removeItem('geriafab_auth_token');
    localStorage.removeItem('geriafab_active_profile_id');
    await TestBed.configureTestingModule({ imports: [AppComponent] }).compileComponents();
    spyOn<any>(AppComponent.prototype, 'startReminderClock').and.stub();
    auth = TestBed.inject(AuthService);
    profiles = TestBed.inject(ProfileService);
    spyOn(profiles, 'get').and.callFake(async id => ({ profile: { ...profiles.createEmpty(), id, personName: 'Oscar' } }));
    spyOn(auth, 'fetchCurrentUser').and.resolveTo({ user });
  });

  async function checkEntry(hasProfiles: boolean, restored: boolean): Promise<void> {
    spyOn(profiles, 'list').and.resolveTo({ profiles: hasProfiles ? [{ id: 1, personName: 'Oscar' }] : [] });
    if (restored) {
      localStorage.setItem('geriafab_auth_session', JSON.stringify(user));
      localStorage.setItem('geriafab_auth_token', 'test-token');
    }
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    if (!restored) {
      spyOn(auth, 'login').and.callFake(async () => { auth.setSession(user, 'test-token'); return user; });
      fixture.componentInstance.authForm.email = user.email;
      fixture.componentInstance.authForm.password = 'password';
      fixture.componentInstance.submitAuth();
      await new Promise(resolve => setTimeout(resolve, 20));
      await fixture.whenStable();
    }
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.profile-selection-page') !== null).toBe(hasProfiles);
    expect(el.querySelector('.settings-panel') !== null).toBe(!hasProfiles);
    expect(el.querySelector('.voice-stage')).toBeNull();
    fixture.destroy();
  }

  it('muestra el selector al iniciar sesion con perfiles', async () => checkEntry(true, false));
  it('abre la creacion al iniciar sesion sin perfiles', async () => checkEntry(false, false));
  it('muestra el selector al recuperar una sesion con perfiles', async () => checkEntry(true, true));
  it('abre la creacion al recuperar una sesion sin perfiles', async () => checkEntry(false, true));

  it('mantiene el formulario visible y muestra el error si las credenciales son incorrectas', async () => {
    let rejectLogin!: (reason: Error) => void;
    const login = spyOn(auth, 'login').and.returnValue(new Promise((_, reject) => { rejectLogin = reject; }));
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentInstance.authForm.email = user.email;
    fixture.componentInstance.authForm.password = 'incorrecta';
    fixture.componentInstance.submitAuth();
    fixture.componentInstance.submitAuth();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.auth-panel')).not.toBeNull();
    expect(el.querySelector('.session-loading')).toBeNull();
    expect(login).toHaveBeenCalledTimes(1);
    expect((el.querySelector('.auth-submit') as HTMLButtonElement).disabled).toBeTrue();

    rejectLogin(new Error('Correo o contrasena incorrectos.'));
    await new Promise(resolve => setTimeout(resolve, 20));
    fixture.detectChanges();
    expect(el.querySelector('.auth-panel')).not.toBeNull();
    expect(el.querySelector('.session-loading')).toBeNull();
    expect(el.querySelector('.auth-message')?.textContent).toContain('Correo o contrasena incorrectos.');
    expect((el.querySelector('.auth-submit') as HTMLButtonElement).disabled).toBeFalse();
    fixture.destroy();
  });

  it('muestra la carga de cuenta solo despues de validar las credenciales', async () => {
    let finishProfiles!: (value: { profiles: { id: number; personName: string }[] }) => void;
    spyOn(auth, 'login').and.callFake(async () => { auth.setSession(user, 'test-token'); return user; });
    spyOn(profiles, 'list').and.returnValue(new Promise(resolve => { finishProfiles = resolve; }));
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentInstance.authForm.email = user.email;
    fixture.componentInstance.authForm.password = 'correcta';
    fixture.componentInstance.submitAuth();
    await new Promise(resolve => setTimeout(resolve, 20));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.session-loading-spinner')).not.toBeNull();
    expect(el.querySelector('.auth-panel')).toBeNull();

    finishProfiles({ profiles: [{ id: 1, personName: 'Oscar' }] });
    await new Promise(resolve => setTimeout(resolve, 20));
    fixture.detectChanges();
    expect(el.querySelector('.profile-selection-page')).not.toBeNull();
    fixture.destroy();
  });
});

describe('Control de música por voz', () => {
  const speechWindow = window as Window & { SpeechRecognition?: new () => SpeechRecognitionInstance };
  let originalRecognition: PropertyDescriptor | undefined;
  let component: AppComponent;
  let microphone: SpeechRecognitionInstance;
  let startMic: jasmine.Spy<(track?: MediaStreamTrack) => void>;
  let stopMic: jasmine.Spy;
  let results: SpeechRecognitionEventLike['results'][number][];
  let interpret: jasmine.Spy<MusicService['interpretControl']>;

  beforeEach(async () => {
    localStorage.removeItem('geriafab_auth_session');
    localStorage.removeItem('geriafab_auth_token');
    await TestBed.configureTestingModule({ imports: [AppComponent] }).compileComponents();
    component = TestBed.createComponent(AppComponent).componentInstance;
    component.musicResults = ['primera', 'segunda', 'tercera'].map(videoId => ({
      videoId, title: videoId, channel: '', thumbnail: '',
    }));
    interpret = spyOn(TestBed.inject(MusicService), 'interpretControl').and.resolveTo(null);
    originalRecognition = Object.getOwnPropertyDescriptor(window, 'SpeechRecognition');
    results = [];
    stopMic = jasmine.createSpy('stop');
    startMic = jasmine.createSpy('start').and.callFake(function (this: SpeechRecognitionInstance) {
      microphone = this;
      results = [];
    });
    class Recognition implements SpeechRecognitionInstance {
      lang = '';
      interimResults = false;
      maxAlternatives = 1;
      start = startMic;
      stop = stopMic;
      onresult = null;
      onend = null;
      onerror = null;
    }
    Object.defineProperty(speechWindow, 'SpeechRecognition', { configurable: true, value: Recognition });
  });

  afterEach(() => {
    if (originalRecognition) Object.defineProperty(speechWindow, 'SpeechRecognition', originalRecognition);
    else delete speechWindow.SpeechRecognition;
  });

  function say(...transcripts: string[]): void {
    microphone.onspeechstart?.();
    results.push(Object.assign(transcripts.map(transcript => ({ transcript })), { isFinal: true }));
    microphone.onresult?.({ results });
    tick(650);
  }

  it('recibe pausa, volumen, siguiente y reanudación sin reiniciar el micrófono', fakeAsync(() => {
    spyOn<any>(component, 'supportsMusicMicrophone').and.returnValue(false);
    component.playSongAt(0);
    tick();
    say('Pon en pausa, por favor.');
    expect(component.musicPaused).toBeTrue();
    say('¿Me puede bajar el volumen un poquito?');
    expect(component.musicVolume).toBe(30);
    say('seguían', 'siguien');
    expect(component.currentVideoId).toBe('segunda');
    say('Pausa');
    say('Sigue con la música');
    expect(component.musicPaused).toBeFalse();
    expect(startMic).toHaveBeenCalledTimes(1);
    expect(stopMic).not.toHaveBeenCalled();
    expect(interpret).not.toHaveBeenCalled();
    expect(component.micLabel).toBe('Escuchando');
    component.toggleListening();
    flush();
  }));

  it('interpreta frases libres, ignora letras y descarta órdenes atrasadas', fakeAsync(() => {
    spyOn<any>(component, 'supportsMusicMicrophone').and.returnValue(false);
    component.playSongAt(0);
    tick();
    say('En el silencio de la noche, mi corazón te llama');
    expect(component.showContactsPanel).toBeFalse();
    expect(component.musicPaused).toBeFalse();
    interpret.and.resolveTo('pause');
    say('Déjala ahí un momento que me llaman');
    expect(component.musicPaused).toBeTrue();

    let respond!: (intent: 'volumeDown') => void;
    interpret.and.returnValue(new Promise(resolve => { respond = resolve; }));
    say('El sonido me tapa lo que dice mi hermana');
    const pending = interpret.calls.mostRecent().args[2];
    say('Siguiente');
    respond('volumeDown');
    tick();
    expect(pending.aborted).toBeTrue();
    expect(component.musicVolume).toBe(50);
    expect(component.currentVideoId).toBe('segunda');
    component.toggleListening();
    flush();
  }));

  it('envía una pausa recibida durante la carga cuando el reproductor responde', fakeAsync(() => {
    spyOn<any>(component, 'supportsMusicMicrophone').and.returnValue(false);
    const frame = { postMessage: jasmine.createSpy('postMessage') };
    Reflect.set(component, 'musicFrame', { nativeElement: { contentWindow: frame } });
    component.playSongAt(0);
    tick();
    say('Pausa');
    expect(frame.postMessage).not.toHaveBeenCalled();

    component.onMusicFrameLoad();
    const origin = 'https://www.youtube.com';
    component.onMusicPlayerMessage({
      origin, source: frame,
      data: JSON.stringify({
        event: 'initialDelivery', info: { videoData: { video_id: 'primera' }, duration: 120, playerState: 1 },
      }),
    } as unknown as MessageEvent);
    expect(component.musicPaused).toBeTrue();
    expect(frame.postMessage).toHaveBeenCalledWith(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), origin);
    say('Reanuda');
    expect(frame.postMessage).toHaveBeenCalledWith(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), origin);
    component.toggleListening();
    tick(15000);
  }));

  it('reconoce la pista del micrófono con cancelación de eco y la libera al apagarlo', fakeAsync(() => {
    spyOn<any>(component, 'supportsMusicMicrophone').and.returnValue(true);
    const track = { readyState: 'live', stop: jasmine.createSpy('stopTrack') } as unknown as MediaStreamTrack;
    const getMicrophone = spyOn(navigator.mediaDevices, 'getUserMedia').and.resolveTo({
      getAudioTracks: () => [track], getTracks: () => [track],
    } as MediaStream);
    component.playSongAt(0);
    tick();
    expect(getMicrophone).toHaveBeenCalledOnceWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    expect(startMic).toHaveBeenCalledOnceWith(track);
    component.toggleListening();
    expect(track.stop).toHaveBeenCalledTimes(1);
    flush();
  }));
});
