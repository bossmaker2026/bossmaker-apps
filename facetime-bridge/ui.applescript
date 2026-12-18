-- FaceTime bridge: read or press what FaceTime shows (v1.0.0, Dec 18, 2026).
-- Run by agent.mjs:  osascript ui.applescript list            -> one line per item: process, role, name, description, value (tab separated)
--                    osascript ui.applescript click Call End  -> presses the first button named like one of the words; prints "clicked ..." or "none"
-- Needs: System Settings > Privacy & Security > Accessibility allowed for the app that runs this (Terminal, or node).
-- The process names below are where FaceTime's windows and its call confirmation have lived on recent macOS versions.
-- Unproven on macOS 26 until "node agent.mjs probe" has been run on the real Mac.

on clean(v)
	try
		if v is missing value then return ""
		set t to v as text
		set AppleScript's text item delimiters to {tab, linefeed, return}
		set parts to text items of t
		set AppleScript's text item delimiters to " "
		set t to parts as text
		set AppleScript's text item delimiters to ""
		return t
	on error
		return ""
	end try
end clean

on run argv
	set mode to "list"
	if (count of argv) > 0 then set mode to item 1 of argv
	set wanted to {}
	if (count of argv) > 1 then set wanted to items 2 thru -1 of argv
	set procNames to {"FaceTime", "FaceTimeNotificationCenterService", "NotificationCenter", "UserNotificationCenter"}
	set out to ""
	tell application "System Events"
		repeat with pn in procNames
			set pName to pn as text
			if exists (process pName) then
				tell process pName
					set els to {}
					try
						set els to entire contents of every window
					end try
					repeat with grp in els
						set grpItems to {}
						try
							set grpItems to grp as list
						on error
							set grpItems to {grp}
						end try
						repeat with e in grpItems
							try
								set r to my clean(role of e)
								set n to ""
								set d to ""
								set v to ""
								try
									set n to my clean(name of e)
								end try
								try
									set d to my clean(description of e)
								end try
								try
									if r is "AXStaticText" then set v to my clean(value of e)
								end try
								if mode is "click" then
									if r is "AXButton" then
										repeat with w in wanted
											set wText to w as text
											ignoring case
												if n is wText or d is wText then
													click e
													return "clicked " & pName & " " & wText
												end if
											end ignoring
										end repeat
									end if
								else
									if r is "AXButton" or r is "AXStaticText" then set out to out & pName & tab & r & tab & n & tab & d & tab & v & linefeed
								end if
							end try
						end repeat
					end repeat
				end tell
			end if
		end repeat
	end tell
	if mode is "click" then return "none"
	return out
end run
