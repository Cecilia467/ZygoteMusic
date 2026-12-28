package cn.yamakiri.zygote.crypto;

import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public class AES {
  private static final String AES_MODE_CBC_PKCS7Padding = "AES/CBC/PKCS7Padding";
  private static final String AES_MODE_ECB_NoPadding = "AES/ECB/NoPadding";

  private static byte[] decodeBase64(String data) {
    return Base64.decode(data, Base64.DEFAULT);
  }

  private static String encodeBase64(byte[] data) {
    return new String(Base64.encode(data, Base64.NO_WRAP), StandardCharsets.UTF_8);
  }

  private static void validateKey(byte[] key) {
    if (key == null || (key.length != 16 && key.length != 24 && key.length != 32)) {
      throw new IllegalArgumentException("AES key must be 16, 24 or 32 bytes");
    }
  }

  private static boolean isCbc(String mode) {
    return mode != null && mode.toUpperCase(Locale.ROOT).contains("/CBC/");
  }

  private static void validateIv(byte[] iv) {
    if (iv == null || iv.length != 16) {
      throw new IllegalArgumentException("AES CBC IV must be 16 bytes");
    }
  }

  public static String encrypt(byte[] data, byte[] key, byte[] iv, String mode) {
    String encryptedBase64 = "";
    try {
      validateKey(key);
      Cipher cipher = Cipher.getInstance(mode);
      SecretKeySpec secretKeySpec = new SecretKeySpec(key, "AES");
      if (isCbc(mode)) {
        validateIv(iv);
        cipher.init(Cipher.ENCRYPT_MODE, secretKeySpec, new IvParameterSpec(iv));
      } else {
        cipher.init(Cipher.ENCRYPT_MODE, secretKeySpec);
      }
      encryptedBase64 = encodeBase64(cipher.doFinal(data));
    } catch (Exception e) {
      e.printStackTrace();
      throw new RuntimeException("AES encrypt failed", e);
    }
    return encryptedBase64;
  }

  public static String encrypt(byte[] data, byte[] key, String mode) {
    String encryptedBase64 = "";
    try {
      validateKey(key);
      Cipher cipher = Cipher.getInstance(mode);
      SecretKeySpec secretKeySpec = new SecretKeySpec(key, "AES");
      cipher.init(Cipher.ENCRYPT_MODE, secretKeySpec);
      encryptedBase64 = encodeBase64(cipher.doFinal(data));
    } catch (Exception e) {
      e.printStackTrace();
      throw new RuntimeException("AES encrypt failed", e);
    }
    return encryptedBase64;
  }

  public static String encrypt(String data, String key, String iv, String mode) {
    return "".equals(iv) ? encrypt(decodeBase64(data), decodeBase64(key), mode)
      : encrypt(decodeBase64(data), decodeBase64(key), decodeBase64(iv), mode);
  }


  public static String decrypt(byte[] data, byte[] key, byte[] iv, String mode) {
    String decryptedString = "";
    try {
      validateKey(key);
      Cipher cipher = Cipher.getInstance(mode);
      SecretKeySpec secretKeySpec = new SecretKeySpec(key, "AES");
      if (isCbc(mode)) {
        validateIv(iv);
        cipher.init(Cipher.DECRYPT_MODE, secretKeySpec, new IvParameterSpec(iv));
      } else {
        cipher.init(Cipher.DECRYPT_MODE, secretKeySpec);
      }
      decryptedString = new String(cipher.doFinal(data), StandardCharsets.UTF_8);
    } catch (Exception e) {
      e.printStackTrace();
      throw new RuntimeException("AES decrypt failed", e);
    }
    return decryptedString;
  }

  public static String decrypt(byte[] data, byte[] key, String mode) {
    String decryptedString = "";
    try {
      validateKey(key);
      Cipher cipher = Cipher.getInstance(mode);
      SecretKeySpec secretKeySpec = new SecretKeySpec(key, "AES");
      cipher.init(Cipher.DECRYPT_MODE, secretKeySpec);
      decryptedString = new String(cipher.doFinal(data), StandardCharsets.UTF_8);
    } catch (Exception e) {
      e.printStackTrace();
      throw new RuntimeException("AES decrypt failed", e);
    }
    return decryptedString;
  }

  public static String decrypt(String data, String key, String iv, String mode) {
    return "".equals(iv) ? decrypt(decodeBase64(data), decodeBase64(key), mode)
      : decrypt(decodeBase64(data), decodeBase64(key), decodeBase64(iv), mode);
  }

}
