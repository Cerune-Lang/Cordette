using System;
using System.Reflection;
using System.Windows.Forms;

// Run the method shipped inside the MSI without launching Cordette or connecting to a bot.
internal static class InstalledWindowTest {
    private static void Main(string[] args) {
        var app = Assembly.LoadFrom(args[0]);
        var display = app.GetType("WindowDisplay", true);
        var restore = display.GetMethod("Restore", BindingFlags.NonPublic | BindingFlags.Static);
        WindowDisplayTest.Check((Action<Form>)Delegate.CreateDelegate(typeof(Action<Form>), restore));
        Console.WriteLine("Verified installed window restoration.");
    }
}
