import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Writes the file named by the first argument in what Java takes for the home
 * directory. Only when that is the home it was given through the environment:
 * otherwise it is the real one, and this must not write there.
 */
public class Home {
  public static void main(String[] args) throws Exception {
    if (args.length == 0) return; // asked only whether Java can run this file
    String home = System.getProperty("user.home");
    boolean windows = System.getProperty("os.name").startsWith("Windows");
    String given = System.getenv(windows ? "USERPROFILE" : "HOME");
    if (given == null || !Path.of(home).equals(Path.of(given))) {
      System.out.println("java was not told about the scratch home");
      System.exit(3);
    }
    Files.writeString(Path.of(home, args[0]), "written by java\n");
  }
}
