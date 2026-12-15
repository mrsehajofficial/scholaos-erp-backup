import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:scholaos_mobile/core/config/app_config.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/storage/secure_storage.dart';
import 'package:scholaos_mobile/features/auth/auth_models.dart';
import 'package:scholaos_mobile/features/auth/auth_repository.dart';

class AuthState {
  const AuthState({
    this.user,
    this.isInitializing = false,
    this.isSubmitting = false,
    this.errorMessage,
    this.mfaChallengeToken,
  });

  final UserProfile? user;
  final bool isInitializing;
  final bool isSubmitting;
  final String? errorMessage;
  final String? mfaChallengeToken;

  bool get isAuthenticated => user != null;
  bool get mfaRequired => mfaChallengeToken != null;

  AuthState copyWith({
    UserProfile? user,
    bool clearUser = false,
    bool? isInitializing,
    bool? isSubmitting,
    String? errorMessage,
    bool clearError = false,
    String? mfaChallengeToken,
    bool clearMfa = false,
  }) {
    return AuthState(
      user: clearUser ? null : (user ?? this.user),
      isInitializing: isInitializing ?? this.isInitializing,
      isSubmitting: isSubmitting ?? this.isSubmitting,
      errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
      mfaChallengeToken: clearMfa ? null : (mfaChallengeToken ?? this.mfaChallengeToken),
    );
  }
}

class AuthNotifier extends StateNotifier<AuthState> {
  AuthNotifier(this._repository, {bool autoRestore = true})
      : super(AuthState(isInitializing: autoRestore)) {
    if (autoRestore) {
      restore();
    }
  }

  final AuthRepositoryBase _repository;

  Future<void> restore() async {
    state = state.copyWith(isInitializing: true, clearError: true);
    final profile = await _repository.restoreSession();
    state = state.copyWith(
      user: profile,
      clearUser: profile == null,
      isInitializing: false,
    );
  }

  Future<bool> login({
    required String email,
    required String password,
    String? schoolSlug,
  }) async {
    state = state.copyWith(isSubmitting: true, clearError: true, clearMfa: true);
    try {
      final profile = await _repository.login(
        email: email,
        password: password,
        schoolSlug: schoolSlug,
      );
      state = state.copyWith(
        user: profile,
        isSubmitting: false,
        clearError: true,
        clearMfa: true,
      );
      return true;
    } on MfaRequiredException catch (mfa) {
      state = state.copyWith(
        isSubmitting: false,
        mfaChallengeToken: mfa.challengeToken,
        clearError: true,
      );
      return false;
    } on ApiException catch (err) {
      state = state.copyWith(
        isSubmitting: false,
        errorMessage: err.detail,
      );
      return false;
    } catch (err) {
      state = state.copyWith(
        isSubmitting: false,
        errorMessage: err.toString(),
      );
      return false;
    }
  }

  Future<bool> verifyMfa(String code) async {
    final token = state.mfaChallengeToken;
    if (token == null) return false;
    state = state.copyWith(isSubmitting: true, clearError: true);
    try {
      final profile = await _repository.verifyMfa(challengeToken: token, code: code);
      state = state.copyWith(
        user: profile,
        isSubmitting: false,
        clearError: true,
        clearMfa: true,
      );
      return true;
    } on ApiException catch (err) {
      state = state.copyWith(isSubmitting: false, errorMessage: err.detail);
      return false;
    } catch (err) {
      state = state.copyWith(isSubmitting: false, errorMessage: err.toString());
      return false;
    }
  }

  void cancelMfa() {
    state = state.copyWith(clearMfa: true, clearError: true);
  }

  Future<void> logout() async {
    await _repository.logout();
    state = const AuthState(isInitializing: false);
  }

  void handleSessionExpired({String? reason}) {
    state = AuthState(
      isInitializing: false,
      errorMessage: reason ?? 'Your session has expired or was revoked. Please sign in again.',
    );
  }
}

final apiBaseUrlProvider = StateProvider<String>((ref) => AppConfig.apiBaseUrl);

final tokenStorageProvider = Provider<TokenStorage>((ref) => SecureTokenStorage());

final authDioClientProvider = Provider<AuthDioClient>(
  (ref) => AuthDioClient(
    tokenStorage: ref.watch(tokenStorageProvider),
    baseUrl: ref.watch(apiBaseUrlProvider),
  ),
);

final authRepositoryProvider = Provider<AuthRepositoryBase>(
  (ref) => AuthRepository(
    dioClient: ref.watch(authDioClientProvider),
    tokenStorage: ref.watch(tokenStorageProvider),
  ),
);

final authNotifierProvider = StateNotifierProvider<AuthNotifier, AuthState>(
  (ref) {
    final dioClient = ref.watch(authDioClientProvider);
    final notifier = AuthNotifier(ref.watch(authRepositoryProvider));
    dioClient.onSessionExpired = () => notifier.handleSessionExpired();
    return notifier;
  },
);
