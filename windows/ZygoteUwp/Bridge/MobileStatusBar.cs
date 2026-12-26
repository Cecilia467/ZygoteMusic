using System;
using System.Threading.Tasks;
using Windows.UI;
using Windows.UI.ViewManagement;

namespace ZygoteUwp
{
    /// <summary>
    /// Thin wrapper around the mobile-only StatusBar API (Windows.Phone.PhoneContract).
    /// Kept in its own class so desktop code paths never JIT methods that reference the
    /// phone contract; every method is also guarded by try/catch because the API is absent
    /// or inert on desktop Windows.
    /// </summary>
    internal static class MobileStatusBar
    {
        public static async Task<bool> SetVisibleAsync(bool visible)
        {
            try
            {
                StatusBar bar = StatusBar.GetForCurrentView();
                if (bar == null)
                {
                    return false;
                }
                if (visible)
                {
                    await bar.ShowAsync();
                }
                else
                {
                    await bar.HideAsync();
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static async Task<double> ApplyAsync(bool? visible, Color? background, Color? foreground)
        {
            double height = 0;
            try
            {
                StatusBar bar = StatusBar.GetForCurrentView();
                if (bar == null)
                {
                    return 0;
                }
                if (visible.HasValue)
                {
                    if (visible.Value)
                    {
                        await bar.ShowAsync();
                    }
                    else
                    {
                        await bar.HideAsync();
                    }
                }
                if (background.HasValue)
                {
                    try
                    {
                        bar.BackgroundColor = background.Value;
                    }
                    catch
                    {
                    }
                }
                if (foreground.HasValue)
                {
                    try
                    {
                        bar.ForegroundColor = foreground.Value;
                    }
                    catch
                    {
                    }
                }
                // OccupiedRect is not exposed on every OS build; callers derive the inset from
                // ApplicationView.VisibleBounds / Window.Bounds instead.
                return height;
            }
            catch
            {
                return height;
            }
        }
    }
}
