import 'package:dio/dio.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/storage/secure_storage.dart';
import 'package:scholaos_mobile/features/auth/auth_models.dart';

class MfaRequiredException implements Exception {
  MfaRequiredException(this.challengeToken);
  final String challengeToken;
}

abstract class AuthRepositoryBase {
  Future<UserProfile?> restoreSession();
  Future<UserProfile> login({
    required String email,
    required String password,
    String? schoolSlug,
  });
  Future<UserProfile> verifyMfa({
    required String challengeToken,
    required String code,
  });
  Future<void> logout();
}

class AuthRepository implements AuthRepositoryBase {
  AuthRepository({
    required AuthDioClient dioClient,
    required TokenStorage tokenStorage,
  })  : _dioClient = dioClient,
        _tokenStorage = tokenStorage;

  final AuthDioClient _dioClient;
  final TokenStorage _tokenStorage;

  @override
  Future<UserProfile?> restoreSession() async {
    final tokens = await _tokenStorage.readTokens();
    if (tokens == null) return null;
    try {
      final response = await _dioClient.client.get<Map<String, dynamic>>('/auth/me');
      return UserProfile.fromJson(response.data!);
    } on DioException {
      await _tokenStorage.clearTokens();
      return null;
    }
  }

  @override
  Future<UserProfile> login({
    required String email,
    required String password,
    String? schoolSlug,
  }) async {
    try {
      final response = await _dioClient.client.post<Map<String, dynamic>>(
        '/auth/login',
        data: {
          'email': email.trim(),
          'password': password,
          'school_slug': schoolSlug != null && schoolSlug.trim().isNotEmpty
              ? schoolSlug.trim().toLowerCase()
              : null,
          'client_type': 'mobile',
          'device_info': 'ScholaOS Android Mobile',
        },
        options: Options(extra: {'skipAuth': true}),
      );
      final parsed = LoginResponse.fromJson(response.data!);
      if (parsed.mfaRequired && parsed.challengeToken != null) {
        throw MfaRequiredException(parsed.challengeToken!);
      }
      await _tokenStorage.saveTokens(
        AuthTokens(
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken,
        ),
      );
      return parsed.user!;
    } catch (err) {
      if (err is MfaRequiredException) rethrow;
      throw mapDioError(err);
    }
  }

  @override
  Future<UserProfile> verifyMfa({
    required String challengeToken,
    required String code,
  }) async {
    try {
      final response = await _dioClient.client.post<Map<String, dynamic>>(
        '/auth/mfa/verify',
        data: {
          'challenge_token': challengeToken,
          'code': code.trim(),
          'client_type': 'mobile',
        },
        options: Options(extra: {'skipAuth': true}),
      );
      final parsed = LoginResponse.fromJson(response.data!);
      await _tokenStorage.saveTokens(
        AuthTokens(
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken,
        ),
      );
      return parsed.user!;
    } catch (err) {
      throw mapDioError(err);
    }
  }

  @override
  Future<void> logout() async {
    final tokens = await _tokenStorage.readTokens();
    try {
      if (tokens != null) {
        await _dioClient.client.post<Map<String, dynamic>>(
          '/auth/logout',
          data: {'refresh_token': tokens.refreshToken},
        );
      }
    } catch (_) {
      // Clear local credentials even if network logout fails.
    } finally {
      await _tokenStorage.clearTokens();
    }
  }
}
